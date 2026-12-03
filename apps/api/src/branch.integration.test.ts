import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator, readVerifiedAccessToken } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "branch-integration-secret";

const tenant = "b2111111-1111-4111-8111-111111111010";
const otherTenant = "b2222222-2222-4222-8222-222222222010";
const seat = "b2111111-1111-4111-8111-111111111011";
const otherSeat = "b2222222-2222-4222-8222-222222222011";
const mainUser = "b2111111-1111-4111-8111-111111111101";
const mainAuth = "b2111111-1111-4111-8111-111111111102";
const mainMembership = "b2111111-1111-4111-8111-111111111103";
const otherUser = "b2222222-2222-4222-8222-222222222101";
const otherAuth = "b2222222-2222-4222-8222-222222222102";
const otherMembership = "b2222222-2222-4222-8222-222222222103";
const operatorCallerUser = "b2111111-1111-4111-8111-111111111201";
const operatorCallerAuth = "b2111111-1111-4111-8111-111111111202";
const operatorCallerMembership = "b2111111-1111-4111-8111-111111111203";
const branchAuth = "b2111111-1111-4111-8111-111111111301";
const operatorAuth = "b2111111-1111-4111-8111-111111111302";
const wrongAuth = "b2111111-1111-4111-8111-111111111303";
const emails: Record<string, string> = {
  [branchAuth]: "branch@example.com",
  [operatorAuth]: "operator@example.com",
  [wrongAuth]: "other@example.com",
};

const market = {
  code: "market",
  name: "Market Desk",
  email: "market@example.com",
  phone: "+12015550100",
  timezone: "UTC",
  addressLine1: "20 Market Street",
  locality: "Boston",
  countryCode: "US",
  copyMainAgentAddress: false,
  administratorName: "Mina Cole",
  administratorEmail: "branch@example.com",
  sendInvitation: true,
};

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ email_verified: true, email: emails[authUserId] ?? "main@example.com" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("branch administration stays inside the selected workspace", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const tokens = new Map<string, string[]>();
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    branches: database.branches,
    confirmIdentity: async (header) => {
      const verified = await readVerifiedAccessToken({ secret }, header);
      if (!verified) {
        return { status: "unauthorized" };
      }
      const email = emails[verified.authUserId];
      return email
        ? { status: "ok", authUserId: verified.authUserId, email }
        : { status: "unconfirmed" };
    },
    deliverInvitation: async (input) => {
      const list = tokens.get(input.to) ?? [];
      list.push(input.token);
      tokens.set(input.to, list);
      return { delivered: false };
    },
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (
         id, code, name, legal_name, email, phone, timezone, address_line1, locality, country_code
       ) VALUES
         ($1, 'harbor', 'Harbor', 'Harborlight Exchange LLC', 'hello@harbor.example', '+15551001000', 'UTC', '10 Harbor Street', 'Boston', 'US'),
         ($2, 'other', 'Other', 'Other Exchange LLC', 'hello@other.example', '+15551001999', 'UTC', '9 Other Street', 'Cambridge', 'US')`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
         ($1, $2, 'seat', 'Seat'),
         ($3, $4, 'seat', 'Seat')`,
      [seat, tenant, otherSeat, otherTenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Main admin'),
         ($3, $4, 'Other admin'),
         ($5, $6, 'Operator caller')`,
      [mainUser, mainAuth, otherUser, otherAuth, operatorCallerUser, operatorCallerAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $2, $3, $4, 'MAIN_ADMIN'),
         ($5, $6, $7, $8, 'MAIN_ADMIN'),
         ($9, $2, $3, $10, 'OPERATOR')`,
      [
        mainMembership,
        tenant,
        seat,
        mainUser,
        otherMembership,
        otherTenant,
        otherSeat,
        otherUser,
        operatorCallerMembership,
        operatorCallerUser,
      ],
    );

    const mainToken = await sign(mainAuth);
    const otherToken = await sign(otherAuth);
    const operatorToken = await sign(operatorCallerAuth);
    const mainHeaders = { authorization: `Bearer ${mainToken}`, "x-membership-id": mainMembership };

    const denied = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { authorization: `Bearer ${operatorToken}`, "x-membership-id": operatorCallerMembership, "idempotency-key": "branch-denied-01" },
      payload: market,
    });
    assert.equal(denied.statusCode, 403);

    const missingWorkspace = await app.inject({
      method: "GET",
      url: "/agent/sub-agents",
      headers: { authorization: `Bearer ${mainToken}` },
    });
    assert.equal(missingWorkspace.statusCode, 400);

    const created = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-market-01" },
      payload: market,
    });
    assert.equal(created.statusCode, 201);
    const createdBody = created.json() as { id: string; status: string; invitationStatus: string; token?: string };
    assert.equal(createdBody.status, "DRAFT");
    assert.equal(createdBody.invitationStatus, "PENDING · FAILED");
    assert.equal(createdBody.token, undefined);

    const kenyaLocal = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-kenya-local" },
      payload: { ...market, code: "kenya-local", name: "Kenya Local", phone: "0712 345 678", phoneCountry: "KE", countryCode: "KE", locality: "Nairobi" },
    });
    assert.equal(kenyaLocal.statusCode, 201);
    const kenyaInternational = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-kenya-intl" },
      payload: { ...market, code: "kenya-intl", name: "Kenya International", phone: "+254712345678", phoneCountry: "US", countryCode: "KE", locality: "Nairobi" },
    });
    assert.equal(kenyaInternational.statusCode, 201);
    const kenyaPhones = await admin.query(
      "SELECT code, phone FROM app.sub_agents WHERE code IN ('kenya-local', 'kenya-intl') ORDER BY code",
    );
    assert.equal(kenyaPhones.rows[0].phone, "+254712345678");
    assert.equal(kenyaPhones.rows[1].phone, "+254712345678");

    const passwordBranch = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-sign-in-01" },
      payload: {
        code: "sign-in",
        name: "Sign-in Desk",
        email: "",
        phone: "+12015550109",
        timezone: "UTC",
        addressLine1: "1 Sign Street",
        locality: "Boston",
        countryCode: "US",
        copyMainAgentAddress: false,
        administratorName: "Sign Admin",
        administratorUsername: "sign.admin",
        administratorPassword: "temporary-pass",
      },
    });
    assert.equal(passwordBranch.statusCode, 201, passwordBranch.body);
    const signedBody = passwordBranch.json() as { id: string; signInState: string; invitationStatus: string };
    assert.equal(signedBody.signInState, "temporary");
    assert.equal(signedBody.invitationStatus, "none");
    assert.equal(passwordBranch.body.includes("temporary-pass"), false);
    const signedInvites = await admin.query(
      "SELECT count(*)::int AS count FROM app.staff_invitations WHERE sub_agent_id = $1",
      [signedBody.id],
    );
    assert.equal(signedInvites.rows[0].count, 0);
    const signedAdmin = await admin.query(
      `SELECT u.must_change_password, m.role::text AS role
       FROM app.memberships m
       JOIN app.app_users u ON u.id = m.app_user_id
       WHERE m.sub_agent_id = $1`,
      [signedBody.id],
    );
    assert.equal(signedAdmin.rows[0].role, "SUB_AGENT_ADMIN");
    assert.equal(signedAdmin.rows[0].must_change_password, true);
    const signedLimits = await admin.query(
      "SELECT count(*)::int AS count FROM app.sub_agent_limits WHERE sub_agent_id = $1",
      [signedBody.id],
    );
    assert.equal(signedLimits.rows[0].count, 0);
    const signedEmail = await admin.query("SELECT email FROM app.sub_agents WHERE id = $1", [signedBody.id]);
    assert.equal(signedEmail.rows[0].email, null);

    const duplicateCode = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-market-taken" },
      payload: { ...market, name: "Second Market" },
    });
    assert.equal(duplicateCode.statusCode, 409);
    assert.equal((duplicateCode.json() as { field?: string; message?: string }).field, "code");
    assert.match(
      (duplicateCode.json() as { message?: string }).message ?? "",
      /already used under this main agent/,
    );

    const replay = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-market-01" },
      payload: market,
    });
    assert.equal(replay.statusCode, 200);
    assert.equal((replay.json() as { id: string }).id, createdBody.id);
    const inviteCount = await admin.query(
      "SELECT count(*)::int AS count FROM app.staff_invitations WHERE sub_agent_id = $1",
      [createdBody.id],
    );
    assert.equal(inviteCount.rows[0].count, 1);
    const limits = await admin.query(
      "SELECT count(*)::int AS count FROM app.sub_agent_limits WHERE sub_agent_id = $1",
      [createdBody.id],
    );
    assert.equal(limits.rows[0].count, 0);

    const conflict = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-market-01" },
      payload: { ...market, name: "Other Desk" },
    });
    assert.equal(conflict.statusCode, 409);

    const copied = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-east-01" },
      payload: {
        code: "east",
        name: "East Desk",
        email: "east-desk@example.com",
        phone: "+12015550101",
        timezone: "UTC",
        copyMainAgentAddress: true,
        administratorName: "East Admin",
        administratorEmail: "east@example.com",
        sendInvitation: true,
      },
    });
    assert.equal(copied.statusCode, 201);
    const eastId = (copied.json() as { id: string }).id;
    const eastAddress = await admin.query("SELECT address_line1 FROM app.sub_agents WHERE id = $1", [eastId]);
    assert.equal(eastAddress.rows[0].address_line1, "10 Harbor Street");

    const hidden = await app.inject({
      method: "GET",
      url: "/agent/sub-agents",
      headers: { authorization: `Bearer ${otherToken}`, "x-membership-id": otherMembership },
    });
    assert.equal(hidden.statusCode, 200);
    const hiddenCodes = (hidden.json() as { branches: Array<{ code: string }> }).branches.map((branch) => branch.code);
    assert.deepEqual(hiddenCodes, ["seat"]);

    const firstToken = tokens.get("branch@example.com")?.[0] ?? "";
    const wrong = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${await sign(wrongAuth)}` },
      payload: { token: firstToken },
    });
    assert.equal(wrong.statusCode, 403);
    const stillPending = await admin.query(
      "SELECT status::text AS status FROM app.staff_invitations WHERE sub_agent_id = $1",
      [createdBody.id],
    );
    assert.equal(stillPending.rows[0].status, "PENDING");

    const resent = await app.inject({
      method: "POST",
      url: `/agent/sub-agents/${createdBody.id}/invitation`,
      headers: mainHeaders,
    });
    assert.equal(resent.statusCode, 200);
    const afterResend = await admin.query(
      "SELECT count(*)::int AS count FROM app.staff_invitations WHERE sub_agent_id = $1",
      [createdBody.id],
    );
    assert.equal(afterResend.rows[0].count, 1);
    const stale = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${await sign(branchAuth)}` },
      payload: { token: firstToken },
    });
    assert.equal(stale.statusCode, 404);

    const north = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: { ...mainHeaders, "idempotency-key": "branch-north-01" },
      payload: { ...market, code: "north", name: "North Desk", administratorEmail: "north@example.com" },
    });
    assert.equal(north.statusCode, 201);
    const northId = (north.json() as { id: string }).id;
    await admin.query(
      `UPDATE app.staff_invitations
       SET created_at = NOW() - interval '2 minutes', expires_at = NOW() - interval '1 minute'
       WHERE sub_agent_id = $1`,
      [northId],
    );
    const expired = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${await sign(branchAuth)}` },
      payload: { token: tokens.get("north@example.com")?.[0] },
    });
    assert.equal(expired.statusCode, 403);
    assert.equal((expired.json() as { error: string }).error, "expired");

    const currentToken = tokens.get("branch@example.com")?.at(-1) ?? "";
    const unsigned = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      payload: { token: currentToken },
    });
    assert.equal(unsigned.statusCode, 401);
    const accepted = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${await sign(branchAuth)}` },
      payload: { token: currentToken },
    });
    assert.equal(accepted.statusCode, 200);
    const acceptedBody = accepted.json() as { membershipId: string; role: string; subAgentId: string };
    assert.equal(acceptedBody.role, "SUB_AGENT_ADMIN");
    const duplicate = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${await sign(branchAuth)}` },
      payload: { token: currentToken },
    });
    assert.equal(duplicate.statusCode, 409);
    const noBearer = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      payload: { email: "branch@example.com" },
    });
    assert.equal(noBearer.statusCode, 400);

    const branchToken = await sign(branchAuth);
    const beforeActivation = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${branchToken}` },
    });
    assert.equal(
      (beforeActivation.json() as { memberships: unknown[] }).memberships.length,
      0,
    );

    const activated = await app.inject({
      method: "POST",
      url: `/agent/sub-agents/${createdBody.id}/activation`,
      headers: mainHeaders,
    });
    assert.equal(activated.statusCode, 200);
    const visible = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${branchToken}` },
    });
    const visibleMemberships = (visible.json() as { memberships: Array<{ role: string }> }).memberships;
    assert.equal(visibleMemberships[0]?.role, "SUB_AGENT_ADMIN");

    const extraRole = await app.inject({
      method: "POST",
      url: "/branch/users",
      headers: {
        authorization: `Bearer ${branchToken}`,
        "x-membership-id": acceptedBody.membershipId,
        "idempotency-key": "operator-role-01",
      },
      payload: { name: "Amina Ode", username: "amina.ode", password: "ab", role: "PLATFORM_ADMIN" },
    });
    assert.equal(extraRole.statusCode, 400);
    const crossBranch = await app.inject({
      method: "POST",
      url: "/branch/users",
      headers: {
        authorization: `Bearer ${branchToken}`,
        "x-membership-id": mainMembership,
        "idempotency-key": "operator-cross-01",
      },
      payload: { name: "Amina Ode", username: "amina.ode", password: "ab" },
    });
    assert.equal(crossBranch.statusCode, 403);

    const invited = await app.inject({
      method: "POST",
      url: "/branch/users",
      headers: {
        authorization: `Bearer ${branchToken}`,
        "x-membership-id": acceptedBody.membershipId,
        "idempotency-key": "operator-market-01",
      },
      payload: { name: "Amina Ode", username: "amina.ode", password: "ab" },
    });
    assert.equal(invited.statusCode, 201, invited.body);
    const invitedBody = invited.json() as { role: string; token?: string; link?: string; username?: string };
    assert.equal(invitedBody.role, "OPERATOR");
    assert.equal(invitedBody.username, "amina.ode");
    assert.equal(invitedBody.token, undefined);
    assert.equal(invitedBody.link?.includes("/invitations/password?token="), true);
    assert.equal(invitedBody.link?.includes("ab"), false);

    const operatorAppUser = "b2111111-1111-4111-8111-111111111304";
    const firstOperatorMembership = "b2111111-1111-4111-8111-111111111305";
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES ($1, $2, 'Amina Ode')`,
      [operatorAppUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role)
       VALUES ($1, $2, $3, $4, 'OPERATOR')`,
      [firstOperatorMembership, tenant, createdBody.id, operatorAppUser],
    );
    const field = await app.inject({
      method: "POST",
      url: "/agent/sub-agents",
      headers: {
        authorization: `Bearer ${otherToken}`,
        "x-membership-id": otherMembership,
        "idempotency-key": "branch-field-01",
      },
      payload: {
        code: "field",
        name: "Field Desk",
        email: "field@example.com",
        phone: "+12015550102",
        timezone: "UTC",
        addressLine1: "9 Other Street",
        locality: "Cambridge",
        countryCode: "US",
        copyMainAgentAddress: false,
        administratorName: "Amina Ode",
        administratorEmail: "operator@example.com",
        sendInvitation: true,
      },
    });
    assert.equal(field.statusCode, 201);
    const fieldId = (field.json() as { id: string }).id;
    const fieldToken = tokens.get("operator@example.com")?.at(-1) ?? "";
    assert.equal(fieldToken.length > 0, true);
    const fieldActivated = await app.inject({
      method: "POST",
      url: `/agent/sub-agents/${fieldId}/activation`,
      headers: { authorization: `Bearer ${otherToken}`, "x-membership-id": otherMembership },
    });
    assert.equal(fieldActivated.statusCode, 200);

    const operatorSession = await sign(operatorAuth);
    const joinedAgain = await app.inject({
      method: "POST",
      url: "/invitations/accept",
      headers: { authorization: `Bearer ${operatorSession}` },
      payload: { token: fieldToken },
    });
    assert.equal(joinedAgain.statusCode, 200);
    const secondMembership = (joinedAgain.json() as { membershipId: string; role: string }).membershipId;
    assert.equal((joinedAgain.json() as { role: string }).role, "SUB_AGENT_ADMIN");
    const identities = await admin.query(
      "SELECT count(*)::int AS count FROM app.app_users WHERE auth_user_id = $1",
      [operatorAuth],
    );
    assert.equal(identities.rows[0].count, 1);
    const signedIn = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${operatorSession}` },
    });
    const signedInIds = (signedIn.json() as { memberships: Array<{ id: string; role: string }> }).memberships;
    assert.equal(signedInIds.length, 2);

    const disabled = await app.inject({
      method: "POST",
      url: `/branch/users/${firstOperatorMembership}/disable`,
      headers: { authorization: `Bearer ${branchToken}`, "x-membership-id": acceptedBody.membershipId },
    });
    assert.equal(disabled.statusCode, 200);
    const afterDisable = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${operatorSession}` },
    });
    const remaining = (afterDisable.json() as { memberships: Array<{ id: string }> }).memberships.map((item) => item.id);
    assert.equal(remaining.includes(firstOperatorMembership), false);
    assert.equal(remaining.includes(secondMembership), true);
    const blocked = await app.inject({
      method: "GET",
      url: "/branch/users",
      headers: { authorization: `Bearer ${operatorSession}`, "x-membership-id": firstOperatorMembership },
    });
    assert.equal(blocked.statusCode, 403);
    const lostTransfers = await app.inject({
      method: "GET",
      url: `/me/transfers?membershipId=${firstOperatorMembership}`,
      headers: { authorization: `Bearer ${operatorSession}` },
    });
    assert.equal(lostTransfers.statusCode, 403);
    const otherWorkspace = await app.inject({
      method: "GET",
      url: "/branch/users",
      headers: { authorization: `Bearer ${operatorSession}`, "x-membership-id": secondMembership },
    });
    assert.equal(otherWorkspace.statusCode, 200);
    const account = await admin.query(
      "SELECT disabled_at FROM app.app_users WHERE auth_user_id = $1",
      [operatorAuth],
    );
    assert.equal(account.rows[0].disabled_at, null);

    const suspended = await app.inject({
      method: "POST",
      url: `/agent/sub-agents/${createdBody.id}/suspension`,
      headers: mainHeaders,
    });
    assert.equal(suspended.statusCode, 200);
    const blockedInvite = await database.branches.inviteOperator(
      mainUser,
      tenant,
      createdBody.id,
      "operator-after-suspend",
      { name: "Later", email: "later@example.com" },
    );
    assert.equal(blockedInvite.status, "inactive");
    const kept = await admin.query("SELECT count(*)::int AS count FROM app.sub_agents WHERE id = $1", [createdBody.id]);
    assert.equal(kept.rows[0].count, 1);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
