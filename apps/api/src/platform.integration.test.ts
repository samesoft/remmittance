import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "platform-integration-secret";

const adminAuth = "a1111111-1111-4111-8111-111111111001";
const adminUser = "a1111111-1111-4111-8111-111111111002";
const financeAuth = "a1111111-1111-4111-8111-111111111003";
const financeUser = "a1111111-1111-4111-8111-111111111004";
const operatorAuth = "a1111111-1111-4111-8111-111111111005";
const operatorUser = "a1111111-1111-4111-8111-111111111006";
const tenant = "a1111111-1111-4111-8111-111111111010";
const branch = "a1111111-1111-4111-8111-111111111011";
const membership = "a1111111-1111-4111-8111-111111111012";

const company = {
  legalName: "Northwind Remit Platform Ltd",
  tradingName: "Northwind Remit",
  email: "desk@northwind.example",
  phone: "+15551001000",
  addressLine1: "10 Harbor Street",
  locality: "Boston",
  region: "MA",
  postalCode: "02110",
  countryCode: "us",
  timezone: "America/New_York",
  defaultCurrencyCode: "usd",
};

const agent = {
  code: "harbor-new",
  legalName: "Harborlight Exchange LLC",
  email: "hello@harborlight.example",
  phone: "+15551002000",
  timezone: "America/New_York",
  addressLine1: "20 Market Street",
  locality: "Boston",
  region: "MA",
  postalCode: "02111",
  countryCode: "US",
  administratorName: "Mina Cole",
  administratorUsername: "mina.cole",
  administratorPassword: "TempPass1",
};

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("platform setup is limited to platform admin", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  let deliveries = 0;
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    platform: database.platform,
    deliverInvitation: async () => {
      deliveries += 1;
      return { delivered: deliveries > 1 };
    },
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `DELETE FROM auth.users WHERE lower(email) = 'mina.cole@staff.remit.local'`,
    ).catch(() => undefined);
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true)
       ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'desk', 'Desk')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'desk', 'Desk')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Platform admin'),
         ($3, $4, 'Finance'),
         ($5, $6, 'Operator')`,
      [adminUser, adminAuth, financeUser, financeAuth, operatorUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES
         ($1, 'PLATFORM_ADMIN'),
         ($2, 'PLATFORM_FINANCE')`,
      [adminUser, financeUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role)
       VALUES ($1, $2, $3, $4, 'OPERATOR')`,
      [membership, tenant, branch, operatorUser],
    );

    const adminToken = await sign(adminAuth);
    const financeToken = await sign(financeAuth);
    const operatorToken = await sign(operatorAuth);

    const missing = await app.inject({ method: "PUT", url: "/platform/company", payload: company });
    assert.equal(missing.statusCode, 401);

    for (const token of [financeToken, operatorToken]) {
      const denied = await app.inject({
        method: "POST",
        url: "/platform/main-agents",
        headers: { authorization: `Bearer ${token}`, "idempotency-key": "platform-denied-01" },
        payload: agent,
      });
      assert.equal(denied.statusCode, 403);
    }

    const agentsBefore = await admin.query("SELECT count(*)::int AS count FROM app.main_agents");
    const saved = await app.inject({
      method: "PUT",
      url: "/platform/company",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: company,
    });
    assert.equal(saved.statusCode, 200);
    const savedBody = saved.json() as { legalName: string; countryCode: string };
    assert.equal(savedBody.legalName, company.legalName);
    assert.equal(savedBody.countryCode, "US");
    const edited = await app.inject({
      method: "PUT",
      url: "/platform/company",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ...company, tradingName: "Northwind Desk" },
    });
    assert.equal(edited.statusCode, 200);
    const agentsAfterCompany = await admin.query("SELECT count(*)::int AS count FROM app.main_agents");
    assert.equal(agentsAfterCompany.rows[0].count, agentsBefore.rows[0].count);
    const facilitiesAfterCompany = await admin.query("SELECT count(*)::int AS count FROM app.funding_facilities");
    assert.equal(facilitiesAfterCompany.rows[0].count, 0);

    const missingKey = await app.inject({
      method: "POST",
      url: "/platform/main-agents",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: agent,
    });
    assert.equal(missingKey.statusCode, 400);

    const created = await app.inject({
      method: "POST",
      url: "/platform/main-agents",
      headers: { authorization: `Bearer ${adminToken}`, "idempotency-key": "platform-register-01" },
      payload: agent,
    });
    assert.equal(created.statusCode, 201);
    const createdBody = created.json() as { id: string; status: string; signInState: string; username: string; token?: string };
    assert.equal(createdBody.status, "DRAFT");
    assert.equal(createdBody.signInState, "temporary");
    assert.equal(createdBody.username, "mina.cole");
    assert.equal(createdBody.token, undefined);
    assert.equal(JSON.stringify(created.json()).includes("TempPass1"), false);
    assert.equal(deliveries, 0);

    const replay = await app.inject({
      method: "POST",
      url: "/platform/main-agents",
      headers: { authorization: `Bearer ${adminToken}`, "idempotency-key": "platform-register-01" },
      payload: agent,
    });
    assert.equal(replay.statusCode, 200);
    assert.equal((replay.json() as { id: string }).id, createdBody.id);
    assert.equal(deliveries, 0);
    const invitations = await admin.query(
      "SELECT count(*)::int AS count FROM app.staff_invitations WHERE main_agent_id = $1",
      [createdBody.id],
    );
    assert.equal(invitations.rows[0].count, 0);
    const seated = await admin.query(
      `SELECT m.role::text AS role, u.must_change_password AS must_change,
              (SELECT count(*)::int FROM app.sub_agent_limits WHERE main_agent_id = m.main_agent_id) AS caps
       FROM app.memberships m
       JOIN app.app_users u ON u.id = m.app_user_id
       WHERE m.main_agent_id = $1`,
      [createdBody.id],
    );
    assert.equal(seated.rows[0]?.role, "MAIN_AGENT_ADMIN");
    assert.equal(seated.rows[0]?.must_change, true);
    assert.equal(seated.rows[0]?.caps, 0);

    const conflict = await app.inject({
      method: "POST",
      url: "/platform/main-agents",
      headers: { authorization: `Bearer ${adminToken}`, "idempotency-key": "platform-register-01" },
      payload: { ...agent, legalName: "Other Exchange LLC" },
    });
    assert.equal(conflict.statusCode, 409);

    const reset = await app.inject({
      method: "POST",
      url: `/platform/main-agents/${createdBody.id}/temporary-password`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: "NextTemp1" },
    });
    assert.equal(reset.statusCode, 200);
    assert.equal(JSON.stringify(reset.json()).includes("NextTemp1"), false);
    assert.equal(deliveries, 0);
    const authUser = await admin.query<{ auth_user_id: string; app_user_id: string }>(
      `SELECT u.auth_user_id::text AS auth_user_id, u.id::text AS app_user_id
       FROM app.app_users u
       JOIN app.memberships m ON m.app_user_id = u.id
       WHERE m.main_agent_id = $1`,
      [createdBody.id],
    );
    const adminSession = await sign(authUser.rows[0]?.auth_user_id ?? "");
    const wrong = await app.inject({
      method: "POST",
      url: "/me/password",
      headers: { authorization: `Bearer ${adminSession}` },
      payload: { currentPassword: "TempPass1", newPassword: "ChosenPass1" },
    });
    assert.equal(wrong.statusCode, 401);
    const changed = await app.inject({
      method: "POST",
      url: "/me/password",
      headers: { authorization: `Bearer ${adminSession}` },
      payload: { currentPassword: "NextTemp1", newPassword: "ChosenPass1" },
    });
    assert.equal(changed.statusCode, 200);
    assert.equal(JSON.stringify(changed.json()).includes("ChosenPass1"), false);
    const me = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${adminSession}` },
    });
    assert.equal(me.statusCode, 200);
    assert.equal((me.json() as { mustChangePassword?: boolean }).mustChangePassword, undefined);

    const activated = await app.inject({
      method: "POST",
      url: `/platform/main-agents/${createdBody.id}/activation`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(activated.statusCode, 200);
    assert.equal((activated.json() as { fundingLabel: string }).fundingLabel, "Active — no funding available");
    const money = await admin.query(
      `SELECT
         (SELECT count(*)::int FROM app.funding_facilities WHERE main_agent_id = $1) AS facilities,
         (SELECT count(*)::int FROM app.journal_entries WHERE main_agent_id = $1) AS journals`,
      [createdBody.id],
    );
    assert.equal(money.rows[0].facilities, 0);
    assert.equal(money.rows[0].journals, 0);

    const opened = await database.authorization.createBranch({
      mainAgentId: createdBody.id,
      code: "market",
      name: "Market Desk",
    });
    assert.equal(opened.status, "ok");

    const suspended = await app.inject({
      method: "POST",
      url: `/platform/main-agents/${createdBody.id}/suspension`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(suspended.statusCode, 200);
    const blocked = await database.authorization.createBranch({
      mainAgentId: createdBody.id,
      code: "north",
      name: "North Desk",
    });
    assert.equal(blocked.status, "inactive");
    await assert.rejects(
      admin.query("SELECT app.finance_assert_active($1::uuid, NULL, NULL)", [createdBody.id]),
      (error: { code?: string }) => error.code === "P0001",
    );
    const kept = await admin.query("SELECT status::text AS status FROM app.main_agents WHERE id = $1", [
      createdBody.id,
    ]);
    assert.equal(kept.rows[0].status, "SUSPENDED");
    const history = await admin.query("SELECT count(*)::int AS count FROM app.sub_agents WHERE main_agent_id = $1", [
      createdBody.id,
    ]);
    assert.equal(history.rows[0].count, 1);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
