import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "authorization-integration-secret";

const tenant1 = "e1111111-1111-4111-8111-111111111111";
const tenant2 = "e2222222-2222-4222-8222-222222222222";
const branchA = "c1111111-1111-4111-8111-111111111201";
const branchB = "c1111111-1111-4111-8111-111111111202";
const branchT2 = "c2222222-2222-4222-8222-222222222201";
const platformAuth = "c1111111-1111-4111-8111-1111111110f1";
const platformUser = "c1111111-1111-4111-8111-1111111110f2";
const mainAuth = "c1111111-1111-4111-8111-111111111011";
const mainUser = "c1111111-1111-4111-8111-111111111012";
const mainMembership = "c1111111-1111-4111-8111-111111111013";
const branchAdminAuth = "c1111111-1111-4111-8111-111111111021";
const branchAdminUser = "c1111111-1111-4111-8111-111111111022";
const branchAdminMembership = "c1111111-1111-4111-8111-111111111023";
const operatorAAuth = "c1111111-1111-4111-8111-111111111031";
const operatorAUser = "c1111111-1111-4111-8111-111111111032";
const operatorAMembership = "c1111111-1111-4111-8111-111111111033";
const operatorBAuth = "c1111111-1111-4111-8111-111111111041";
const operatorBUser = "c1111111-1111-4111-8111-111111111042";
const operatorBMembership = "c1111111-1111-4111-8111-111111111043";
const disabledAuth = "c1111111-1111-4111-8111-111111111051";
const disabledUser = "c1111111-1111-4111-8111-111111111052";
const disabledMembership = "c1111111-1111-4111-8111-111111111053";
const sender = "c1111111-1111-4111-8111-111111111501";
const receiver = "c1111111-1111-4111-8111-111111111502";
const remittance = "c1111111-1111-4111-8111-111111111901";
const participation = "c1111111-1111-4111-8111-111111111801";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({
    role: "PLATFORM_FINANCE",
    app_metadata: { role: "PLATFORM_FINANCE" },
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("authorization decisions use PostgreSQL", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", {
    restrictToRuntimeRole: true,
  });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
  });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true)
       ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES
         ($1, 'harbor', 'Harbor'),
         ($2, 'kindred', 'Kindred')`,
      [tenant1, tenant2],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
         ($1, $4, 'market', 'Market'),
         ($2, $4, 'north', 'North'),
         ($3, $5, 'other', 'Other')`,
      [branchA, branchB, branchT2, tenant1, tenant2],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name, disabled_at) VALUES
         ($1, $2, 'Platform Finance', NULL),
         ($3, $4, 'Main Admin', NULL),
         ($5, $6, 'Branch Admin', NULL),
         ($7, $8, 'Operator A', NULL),
         ($9, $10, 'Operator B', NULL),
         ($11, $12, 'Disabled User', now())`,
      [
        platformUser,
        platformAuth,
        mainUser,
        mainAuth,
        branchAdminUser,
        branchAdminAuth,
        operatorAUser,
        operatorAAuth,
        operatorBUser,
        operatorBAuth,
        disabledUser,
        disabledAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.memberships
         (id, main_agent_id, sub_agent_id, app_user_id, role)
       VALUES
         ($1, $2, $3, $4, 'MAIN_ADMIN'),
         ($5, $2, $3, $6, 'BRANCH_ADMIN'),
         ($7, $2, $3, $8, 'OPERATOR'),
         ($9, $2, $3, $10, 'OPERATOR'),
         ($11, $2, $3, $12, 'OPERATOR')`,
      [
        mainMembership,
        tenant1,
        branchA,
        mainUser,
        branchAdminMembership,
        branchAdminUser,
        operatorAMembership,
        operatorAUser,
        operatorBMembership,
        operatorBUser,
        disabledMembership,
        disabledUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
      [platformUser],
    );
    await admin.query(
      `INSERT INTO app.customers
         (id, main_agent_id, customer_reference, given_name, family_name)
       VALUES
         ($1, $3, 'S-1', 'Sam', 'Sender'),
         ($2, $3, 'R-1', 'Ren', 'Receiver')`,
      [sender, receiver, tenant1],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status
       ) VALUES ($1, $2, 'PROOF-HANDLED', $3, $4, 100, 0, 100, 'USD', 'DRAFT')`,
      [remittance, tenant1, sender, receiver],
    );
    await admin.query(
      `INSERT INTO app.remittance_agent_participations (
         id, main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
       ) VALUES ($1, $2, $3, $4, $5, 'SEND', now())`,
      [participation, tenant1, remittance, operatorBMembership, branchA],
    );

    const platformToken = await sign(platformAuth);
    const mainToken = await sign(mainAuth);
    const branchToken = await sign(branchAdminAuth);
    const operatorAToken = await sign(operatorAAuth);
    const operatorBToken = await sign(operatorBAuth);
    const disabledToken = await sign(disabledAuth);

    const invalid = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: "Bearer not-a-token" },
    });
    assert.equal(invalid.statusCode, 401);
    assert.deepEqual(invalid.json(), { error: "unauthorized" });

    const disabled = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${disabledToken}` },
    });
    assert.equal(disabled.statusCode, 403);
    assert.deepEqual(disabled.json(), { error: "forbidden" });

    const session = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${mainToken}` },
    });
    assert.equal(session.statusCode, 200);
    const sessionBody = session.json() as {
      platformRoles: string[];
      memberships: Array<{ role: string }>;
    };
    assert.deepEqual(sessionBody.platformRoles, []);
    assert.equal(
      sessionBody.memberships.some((membership) => membership.role === "MAIN_ADMIN"),
      true,
    );

    const impersonatedSession = await app.inject({
      method: "GET",
      url: `/me?operatorId=${operatorBUser}`,
      headers: { authorization: `Bearer ${operatorAToken}` },
    });
    assert.equal(impersonatedSession.statusCode, 403);

    const crossTenantBranch = await app.inject({
      method: "POST",
      url: "/branches",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { code: "stolen", name: "Stolen", mainAgentId: tenant2 },
    });
    assert.equal(crossTenantBranch.statusCode, 403);
    const stolen = await admin.query(
      `SELECT count(*)::int AS count FROM app.sub_agents
       WHERE main_agent_id = $1 AND code = 'stolen'`,
      [tenant2],
    );
    assert.equal(stolen.rows[0]?.count, 0);

    const createdBranch = await app.inject({
      method: "POST",
      url: "/branches",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { code: "east", name: "East Desk" },
    });
    assert.equal(createdBranch.statusCode, 201);
    const east = await admin.query(
      `SELECT main_agent_id FROM app.sub_agents WHERE code = 'east'`,
    );
    assert.equal(east.rows[0]?.main_agent_id, tenant1);

    const crossBranchInvite = await app.inject({
      method: "POST",
      url: "/operators",
      headers: { authorization: `Bearer ${branchToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111099",
        displayName: "Outside",
        subAgentId: branchB,
      },
    });
    assert.equal(crossBranchInvite.statusCode, 403);
    const outside = await admin.query(
      `SELECT count(*)::int AS count
       FROM app.memberships membership
       JOIN app.app_users app_user ON app_user.id = membership.app_user_id
       WHERE app_user.auth_user_id = 'c1111111-1111-4111-8111-111111111099'`,
    );
    assert.equal(outside.rows[0]?.count, 0);

    const invited = await app.inject({
      method: "POST",
      url: "/operators",
      headers: { authorization: `Bearer ${branchToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111098",
        displayName: "Invited Operator",
        subAgentId: branchA,
      },
    });
    assert.equal(invited.statusCode, 201);
    const invitedRow = await admin.query(
      `SELECT membership.sub_agent_id, membership.role
       FROM app.memberships membership
       JOIN app.app_users app_user ON app_user.id = membership.app_user_id
       WHERE app_user.auth_user_id = 'c1111111-1111-4111-8111-111111111098'`,
    );
    assert.equal(invitedRow.rows[0]?.sub_agent_id, branchA);
    assert.equal(invitedRow.rows[0]?.role, "OPERATOR");

    const grantedAdmin = await app.inject({
      method: "POST",
      url: "/branch-administrators",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111097",
        displayName: "New Branch Admin",
        subAgentId: branchA,
      },
    });
    assert.equal(grantedAdmin.statusCode, 201);
    const reviewerSideEffect = await admin.query(
      `SELECT count(*)::int AS count
       FROM app.memberships membership
       JOIN app.app_users app_user ON app_user.id = membership.app_user_id
       WHERE app_user.auth_user_id = 'c1111111-1111-4111-8111-111111111097'
         AND membership.role = 'DOCUMENT_REVIEWER'`,
    );
    assert.equal(reviewerSideEffect.rows[0]?.count, 0);

    const explicitReviewer = await app.inject({
      method: "POST",
      url: "/document-reviewers",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111096",
        displayName: "Reviewer",
        subAgentId: branchA,
      },
    });
    assert.equal(explicitReviewer.statusCode, 201);

    const reviewerByBranchAdmin = await app.inject({
      method: "POST",
      url: "/document-reviewers",
      headers: { authorization: `Bearer ${branchToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111095",
        displayName: "Not Granted",
        subAgentId: branchA,
      },
    });
    assert.equal(reviewerByBranchAdmin.statusCode, 403);

    const selfPromotion = await app.inject({
      method: "POST",
      url: "/platform-grants",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { appUserId: mainUser, role: "PLATFORM_FINANCE" },
    });
    assert.equal(selfPromotion.statusCode, 403);
    const grants = await admin.query(
      `SELECT count(*)::int AS count FROM app.platform_grants WHERE app_user_id = $1`,
      [mainUser],
    );
    assert.equal(grants.rows[0]?.count, 0);

    const promoteToMain = await app.inject({
      method: "POST",
      url: "/branch-administrators",
      headers: { authorization: `Bearer ${branchToken}` },
      payload: {
        authUserId: branchAdminAuth,
        displayName: "Branch Admin",
        subAgentId: branchA,
        role: "MAIN_ADMIN",
      },
    });
    assert.equal(promoteToMain.statusCode, 403);
    const mainRows = await admin.query(
      `SELECT count(*)::int AS count FROM app.memberships
       WHERE app_user_id = $1 AND role = 'MAIN_ADMIN'`,
      [branchAdminUser],
    );
    assert.equal(mainRows.rows[0]?.count, 0);

    const operatorEditsLimit = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorAMembership}/operator-limit`,
      headers: { authorization: `Bearer ${operatorAToken}` },
      payload: { amountMinor: 50, operatorId: operatorBUser },
    });
    assert.equal(operatorEditsLimit.statusCode, 403);

    const asOtherOperator = await app.inject({
      method: "GET",
      url: `/me/transfers?operatorId=${operatorBUser}`,
      headers: { authorization: `Bearer ${operatorAToken}` },
    });
    assert.equal(asOtherOperator.statusCode, 403);

    const asOtherMembership = await app.inject({
      method: "GET",
      url: `/me/transfers?membershipId=${operatorBMembership}`,
      headers: { authorization: `Bearer ${operatorAToken}` },
    });
    assert.equal(asOtherMembership.statusCode, 403);

    const handledByB = await app.inject({
      method: "GET",
      url: "/me/transfers",
      headers: { authorization: `Bearer ${operatorBToken}` },
    });
    assert.equal(handledByB.statusCode, 200);
    assert.equal(
      JSON.stringify(handledByB.json()).includes("PROOF-HANDLED"),
      true,
    );

    const handledByA = await app.inject({
      method: "GET",
      url: "/me/transfers",
      headers: { authorization: `Bearer ${operatorAToken}` },
    });
    assert.equal(handledByA.statusCode, 200);
    assert.equal(JSON.stringify(handledByA.json()).includes("PROOF-HANDLED"), false);

    const adminHistory = await app.inject({
      method: "GET",
      url: "/me/transfers",
      headers: { authorization: `Bearer ${mainToken}` },
    });
    assert.equal(adminHistory.statusCode, 200);
    assert.equal(JSON.stringify(adminHistory.json()).includes("PROOF-HANDLED"), false);

    const customerHistory = await app.inject({
      method: "GET",
      url: `/me/transfers?customerId=${sender}`,
      headers: { authorization: `Bearer ${mainToken}` },
    });
    assert.equal(customerHistory.statusCode, 403);

    const credit = await app.inject({
      method: "PUT",
      url: `/main-agents/${tenant1}/funding-facility`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 500000 },
    });
    assert.equal(credit.statusCode, 200);

    const adminCredit = await app.inject({
      method: "PUT",
      url: `/main-agents/${tenant1}/funding-facility`,
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { amountMinor: 1 },
    });
    assert.equal(adminCredit.statusCode, 403);

    const provision = await app.inject({
      method: "POST",
      url: "/main-agents",
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { code: "proof-tenant", name: "Proof Tenant" },
    });
    assert.equal(provision.statusCode, 201);
    const provisionedId = (provision.json() as { id: string }).id;
    const firstCredit = await app.inject({
      method: "PUT",
      url: `/main-agents/${provisionedId}/funding-facility`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 1000 },
    });
    assert.equal(firstCredit.statusCode, 200);
    const deactivateTenant = await app.inject({
      method: "POST",
      url: `/main-agents/${provisionedId}/deactivation`,
      headers: { authorization: `Bearer ${platformToken}` },
    });
    assert.equal(deactivateTenant.statusCode, 200);
    const inactiveCredit = await app.inject({
      method: "PUT",
      url: `/main-agents/${provisionedId}/funding-facility`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 9999 },
    });
    assert.equal(inactiveCredit.statusCode, 403);
    assert.deepEqual(inactiveCredit.json(), { error: "inactive" });
    const creditRow = await admin.query(
      `SELECT approved_credit_minor::text AS amount
       FROM app.funding_facilities WHERE main_agent_id = $1`,
      [provisionedId],
    );
    assert.equal(creditRow.rows[0]?.amount, "1000");

    const branchCap = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branchA}/limit`,
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { amountMinor: 1000 },
    });
    assert.equal(branchCap.statusCode, 200);
    const platformBranchCap = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branchA}/limit`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 2000 },
    });
    assert.equal(platformBranchCap.statusCode, 403);
    const branchCapRow = await admin.query(
      `SELECT cap_minor::text AS amount FROM app.sub_agent_limits WHERE sub_agent_id = $1`,
      [branchA],
    );
    assert.equal(branchCapRow.rows[0]?.amount, "1000");
    const deactivateBranch = await app.inject({
      method: "POST",
      url: `/branches/${branchB}/deactivation`,
      headers: { authorization: `Bearer ${mainToken}` },
    });
    assert.equal(deactivateBranch.statusCode, 200);
    const inactiveBranch = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branchB}/limit`,
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { amountMinor: 1000 },
    });
    assert.equal(inactiveBranch.statusCode, 403);
    assert.deepEqual(inactiveBranch.json(), { error: "inactive" });

    const operatorCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorAMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 100 },
    });
    assert.equal(operatorCap.statusCode, 200);
    const platformOperatorCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorAMembership}/operator-limit`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 200 },
    });
    assert.equal(platformOperatorCap.statusCode, 403);
    const operatorCapRow = await admin.query(
      `SELECT cap_minor::text AS amount FROM app.operator_limits WHERE membership_id = $1`,
      [operatorAMembership],
    );
    assert.equal(operatorCapRow.rows[0]?.amount, "100");
    const deactivateOperator = await app.inject({
      method: "POST",
      url: `/operators/${operatorBMembership}/deactivation`,
      headers: { authorization: `Bearer ${branchToken}` },
    });
    assert.equal(deactivateOperator.statusCode, 200);
    const inactiveOperator = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorBMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 100 },
    });
    assert.equal(inactiveOperator.statusCode, 403);
    assert.deepEqual(inactiveOperator.json(), { error: "inactive" });

    const foreignBranchAdmin = await app.inject({
      method: "POST",
      url: "/branch-administrators",
      headers: { authorization: `Bearer ${mainToken}` },
      payload: {
        authUserId: "c1111111-1111-4111-8111-111111111094",
        displayName: "Foreign",
        subAgentId: branchT2,
        mainAgentId: tenant2,
      },
    });
    assert.equal(foreignBranchAdmin.statusCode, 403);
    const foreign = await admin.query(
      `SELECT count(*)::int AS count FROM app.memberships WHERE sub_agent_id = $1`,
      [branchT2],
    );
    assert.equal(foreign.rows[0]?.count, 0);
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
