import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createDatabase } from "@remit/db";
import type { FastifyInstance } from "fastify";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "dashboard-report-secret";

const capacityTenant = "d5111111-1111-4111-8111-111111111001";
const branchA = "d5111111-1111-4111-8111-111111111011";
const branchB = "d5111111-1111-4111-8111-111111111012";
const branchC = "d5111111-1111-4111-8111-111111111013";
const branchD = "d5111111-1111-4111-8111-111111111014";
const branchE = "d5111111-1111-4111-8111-111111111015";
const branchF = "d5111111-1111-4111-8111-111111111016";
const financeUser = "d5111111-1111-4111-8111-111111111101";
const financeAuth = "d5111111-1111-4111-8111-111111111102";
const mainUser = "d5111111-1111-4111-8111-111111111201";
const mainAuth = "d5111111-1111-4111-8111-111111111202";
const mainMembership = "d5111111-1111-4111-8111-111111111203";
const branchUser = "d5111111-1111-4111-8111-111111111301";
const branchAuth = "d5111111-1111-4111-8111-111111111302";
const branchMembership = "d5111111-1111-4111-8111-111111111303";
const cappedUser = "d5111111-1111-4111-8111-111111111401";
const cappedAuth = "d5111111-1111-4111-8111-111111111402";
const cappedMembership = "d5111111-1111-4111-8111-111111111403";
const openUser = "d5111111-1111-4111-8111-111111111411";
const openAuth = "d5111111-1111-4111-8111-111111111412";
const openMembership = "d5111111-1111-4111-8111-111111111413";
const dualUser = "d5111111-1111-4111-8111-111111111501";
const dualAuth = "d5111111-1111-4111-8111-111111111502";
const dualMainMembership = "d5111111-1111-4111-8111-111111111503";
const dualOperatorMembership = "d5111111-1111-4111-8111-111111111504";
const reviewerUser = "d5111111-1111-4111-8111-111111111601";
const reviewerAuth = "d5111111-1111-4111-8111-111111111602";
const reviewerMembership = "d5111111-1111-4111-8111-111111111603";

const metricTenant = "d5222222-2222-4222-8222-222222222001";
const metricBranch = "d5222222-2222-4222-8222-222222222011";
const metricOther = "d5222222-2222-4222-8222-222222222012";
const metricFinanceUser = "d5222222-2222-4222-8222-222222222101";
const metricFinanceAuth = "d5222222-2222-4222-8222-222222222102";
const metricMainUser = "d5222222-2222-4222-8222-222222222201";
const metricMainAuth = "d5222222-2222-4222-8222-222222222202";
const metricMainMembership = "d5222222-2222-4222-8222-222222222203";
const metricBranchUser = "d5222222-2222-4222-8222-222222222301";
const metricBranchAuth = "d5222222-2222-4222-8222-222222222302";
const metricBranchMembership = "d5222222-2222-4222-8222-222222222303";
const senderUser = "d5222222-2222-4222-8222-222222222401";
const senderAuth = "d5222222-2222-4222-8222-222222222402";
const senderMembership = "d5222222-2222-4222-8222-222222222403";
const payoutUser = "d5222222-2222-4222-8222-222222222411";
const payoutMembership = "d5222222-2222-4222-8222-222222222413";
const quietUser = "d5222222-2222-4222-8222-222222222421";
const quietMembership = "d5222222-2222-4222-8222-222222222423";
const moverUser = "d5222222-2222-4222-8222-222222222431";
const moverMembership = "d5222222-2222-4222-8222-222222222433";
const senderCustomer = "d5222222-2222-4222-8222-222222222501";
const receiverCustomer = "d5222222-2222-4222-8222-222222222502";
const paidRemit = "d5222222-2222-4222-8222-222222222601";
const reviewedRemit = "d5222222-2222-4222-8222-222222222602";
const complianceRemit = "d5222222-2222-4222-8222-222222222603";
const failedRemit = "d5222222-2222-4222-8222-222222222604";
const euroRemit = "d5222222-2222-4222-8222-222222222605";
const todayRemit = "d5222222-2222-4222-8222-222222222606";
const yesterdayRemit = "d5222222-2222-4222-8222-222222222607";
const priorMonthRemit = "d5222222-2222-4222-8222-222222222608";
const movedRemit = "d5222222-2222-4222-8222-222222222609";

type CapacityBody = {
  state: string;
  amountMinor: string | null;
  limitingReason: string;
  basis: string;
  complianceIncluded: boolean;
};

type Counted = { count: number; principalMinor: string };

type DashboardBody = {
  permission: string;
  readOnly: boolean;
  reporting: { timezone: string | null; currencyCode: string; asOf: string; today: { start: string; end: string } | null; month: { start: string; end: string } | null };
  summary: {
    completedSends: { label: string; today: Counted | null; month: Counted | null };
    reversals: { today: Counted | null; month: Counted | null };
    availableToSend: CapacityBody;
  };
  rows?: {
    items: Array<{
      code?: string;
      name?: string;
      subAgentId?: string;
      membershipId?: string;
      displayName?: string;
      completedSends: { today: Counted | null; month: Counted | null };
      reversals: { today: Counted | null; month: Counted | null };
      availableToSend: CapacityBody;
    }>;
    nextCursor: string | null;
  };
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

function appFor(database: ReturnType<typeof createDatabase>): FastifyInstance {
  return buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    finance: database.finance,
    dashboard: database.dashboard,
  });
}

async function moneyOk(result: { status: string }, label: string): Promise<void> {
  assert.equal(result.status, "ok", `${label} ${JSON.stringify(result)}`);
}

async function getDashboard(
  app: FastifyInstance,
  token: string,
  membershipId: string,
  query = "",
): Promise<{ statusCode: number; body: DashboardBody; raw: string }> {
  const response = await app.inject({
    method: "GET",
    url: `/dashboard${query}`,
    headers: { authorization: `Bearer ${token}`, "x-membership-id": membershipId },
  });
  return {
    statusCode: response.statusCode,
    body: response.json() as DashboardBody,
    raw: response.body,
  };
}

describe("dashboard reports", { skip, concurrency: 1 }, () => {
  test("shared pool, zero activity, and closed scopes", async () => {
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
    const app = appFor(database);
    try {
      await reset(admin);
      await admin.query(
        `INSERT INTO app.main_agents (id, code, name, legal_name, status, timezone, compliance_timezone)
         VALUES ($1, 'dash-cap', 'Dash Cap', 'Dash Cap LLC', 'ACTIVE', 'UTC', 'Africa/Nairobi')`,
        [capacityTenant],
      );
      await admin.query(
        `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status) VALUES
           ($2, $1, 'aa', 'Alpha', 'ACTIVE'),
           ($3, $1, 'bb', 'Beta', 'ACTIVE'),
           ($4, $1, 'cc', 'Quiet branch', 'ACTIVE'),
           ($5, $1, 'dd', 'Unconfigured', 'ACTIVE'),
           ($6, $1, 'ee', 'Closed branch', 'ACTIVE'),
           ($7, $1, 'ff', 'Zero cap', 'ACTIVE')`,
        [capacityTenant, branchA, branchB, branchC, branchD, branchE, branchF],
      );
      await admin.query(
        `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
           ($1, $2, 'Finance'),
           ($3, $4, 'Main admin'),
           ($5, $6, 'Branch admin'),
           ($7, $8, 'Capped operator'),
           ($9, $10, 'Open operator'),
           ($11, $12, 'Dual staff'),
           ($13, $14, 'Reviewer')`,
        [
          financeUser, financeAuth, mainUser, mainAuth, branchUser, branchAuth,
          cappedUser, cappedAuth, openUser, openAuth, dualUser, dualAuth, reviewerUser, reviewerAuth,
        ],
      );
      await admin.query(
        `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
        [financeUser],
      );
      await admin.query(
        `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
           ($1, $2, $3, $4, 'MAIN_AGENT_ADMIN'),
           ($5, $2, $3, $6, 'SUB_AGENT_ADMIN'),
           ($7, $2, $3, $8, 'OPERATOR'),
           ($9, $2, $3, $10, 'OPERATOR'),
           ($11, $2, $3, $12, 'MAIN_AGENT_ADMIN'),
           ($13, $2, $3, $12, 'OPERATOR'),
           ($14, $2, $3, $15, 'DOCUMENT_REVIEWER')`,
        [
          mainMembership, capacityTenant, branchA, mainUser,
          branchMembership, branchUser,
          cappedMembership, cappedUser,
          openMembership, openUser,
          dualMainMembership, dualUser,
          dualOperatorMembership,
          reviewerMembership, reviewerUser,
        ],
      );
      await moneyOk(await database.finance.topUp({
        actorUserId: financeUser,
        mainAgentId: capacityTenant,
        amountMinor: 3000n,
        currencyCode: "USD",
        idempotencyKey: "dash-topup-3000",
      }), "topup");
      for (const [branch, amount, key] of [
        [branchA, 8000n, "cap-a"],
        [branchB, 8000n, "cap-b"],
        [branchC, 8000n, "cap-c"],
        [branchE, 8000n, "cap-e"],
        [branchF, 0n, "cap-f"],
      ] as const) {
        await moneyOk(await database.authorization.setBranchCap({
          actorUserId: mainUser,
          subAgentId: branch,
          amountMinor: amount,
          currencyCode: "USD",
        }), key);
      }
      await moneyOk(await database.authorization.setOperatorCap({
        actorUserId: branchUser,
        membershipId: cappedMembership,
        amountMinor: 500n,
        currencyCode: "USD",
      }), "operator-cap");
      await moneyOk(await database.authorization.setOperatorCap({
        actorUserId: branchUser,
        membershipId: dualOperatorMembership,
        amountMinor: 500n,
        currencyCode: "USD",
      }), "dual-cap");
      await admin.query(`UPDATE app.sub_agents SET status = 'SUSPENDED' WHERE id = $1`, [branchE]);

      const mainToken = await sign(mainAuth);
      const branchToken = await sign(branchAuth);
      const cappedToken = await sign(cappedAuth);
      const dualToken = await sign(dualAuth);
      const reviewerToken = await sign(reviewerAuth);

      const main = await getDashboard(app, mainToken, mainMembership);
      assert.equal(main.statusCode, 200, main.raw);
      assert.equal(main.body.permission, "dashboard.main_agent_report");
      assert.equal(main.body.readOnly, true);
      assert.equal(main.body.reporting.timezone, "Africa/Nairobi");
      assert.equal(main.body.reporting.currencyCode, "USD");
      assert.ok(main.body.reporting.asOf);
      assert.equal(main.body.summary.availableToSend.amountMinor, "3000");
      assert.equal(main.body.summary.availableToSend.limitingReason, "main_funding");
      assert.equal(main.body.summary.availableToSend.basis, "total_debit");
      assert.equal(main.body.summary.availableToSend.complianceIncluded, false);
      assert.equal(main.body.summary.completedSends.label, "Completed sends");
      assert.equal(main.body.summary.completedSends.today?.principalMinor, "0");
      const byCode = new Map((main.body.rows?.items ?? []).map((item) => [item.code, item]));
      for (const code of ["aa", "bb", "cc"]) {
        assert.equal(byCode.get(code)?.availableToSend.amountMinor, "3000", code);
        assert.equal(byCode.get(code)?.availableToSend.limitingReason, "main_funding", code);
        assert.equal(byCode.get(code)?.completedSends.month?.count, 0, code);
      }
      assert.equal(byCode.get("dd")?.availableToSend.state, "not_configured");
      assert.equal(byCode.get("dd")?.availableToSend.amountMinor, null);
      assert.equal(byCode.get("ee")?.availableToSend.state, "suspended");
      assert.equal(byCode.get("ee")?.availableToSend.amountMinor, null);
      assert.equal(byCode.get("ff")?.availableToSend.state, "zero");
      assert.equal(byCode.get("ff")?.availableToSend.amountMinor, "0");
      assert.equal(byCode.get("ff")?.availableToSend.limitingReason, "zero_cap");

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await getDashboard(app, mainToken, mainMembership, `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        assert.equal(page.statusCode, 200);
        assert.equal(page.body.summary.availableToSend.amountMinor, "3000");
        assert.equal(page.body.rows?.items.length, 1);
        seen.push(page.body.rows?.items[0]?.code ?? "");
        cursor = page.body.rows?.nextCursor ?? null;
      } while (cursor);
      assert.deepEqual(seen, ["aa", "bb", "cc", "dd", "ee", "ff"]);

      const branchView = await getDashboard(app, branchToken, branchMembership);
      assert.equal(branchView.statusCode, 200);
      assert.equal(branchView.body.permission, "dashboard.branch_team_report");
      assert.equal(branchView.body.summary.availableToSend.amountMinor, "3000");
      const operators = new Map((branchView.body.rows?.items ?? []).map((item) => [item.displayName, item]));
      assert.equal(operators.get("Capped operator")?.availableToSend.amountMinor, "500");
      assert.equal(operators.get("Capped operator")?.availableToSend.limitingReason, "operator_headroom");
      assert.equal(operators.get("Open operator")?.availableToSend.amountMinor, "3000");
      assert.equal(operators.get("Open operator")?.completedSends.today?.principalMinor, "0");

      const own = await getDashboard(app, cappedToken, cappedMembership);
      assert.equal(own.statusCode, 200);
      assert.equal(own.body.permission, "dashboard.operator_report");
      assert.equal(own.body.summary.availableToSend.amountMinor, "500");
      assert.equal("rows" in own.body, false);

      const otherBranch = await getDashboard(app, branchToken, branchMembership, `?subAgentId=${branchB}`);
      assert.equal(otherBranch.statusCode, 403);
      const operatorTeam = await getDashboard(app, cappedToken, cappedMembership, "?report=branch_team");
      assert.equal(operatorTeam.statusCode, 403);
      const mainTeam = await getDashboard(app, mainToken, mainMembership, "?report=branch_team");
      assert.equal(mainTeam.statusCode, 403);
      const reviewer = await getDashboard(app, reviewerToken, reviewerMembership);
      assert.equal(reviewer.statusCode, 403);

      const asOperator = await getDashboard(app, dualToken, dualOperatorMembership);
      assert.equal(asOperator.statusCode, 200);
      assert.equal(asOperator.body.permission, "dashboard.operator_report");
      assert.equal(asOperator.body.summary.availableToSend.amountMinor, "500");
      assert.equal("rows" in asOperator.body, false);
      const asMain = await getDashboard(app, dualToken, dualMainMembership);
      assert.equal(asMain.statusCode, 200);
      assert.equal(asMain.body.permission, "dashboard.main_agent_report");
      assert.equal(asMain.body.summary.availableToSend.amountMinor, "3000");
      assert.equal(asMain.body.rows?.items.length, 6);
    } finally {
      await app.close();
      await database.disconnect();
      await admin.end();
    }
  });

  test("completed sends stay with the sender across payout, reversal, disablement, and branch change", async () => {
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
    const app = appFor(database);
    try {
      await reset(admin);
      await admin.query(
        `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
         VALUES ('EUR', 2, false) ON CONFLICT (code) DO UPDATE SET is_enabled = false`,
      );
      await admin.query(
        `INSERT INTO app.main_agents (id, code, name, legal_name, status, timezone, compliance_timezone)
         VALUES ($1, 'dash-metric', 'Dash Metric', 'Dash Metric LLC', 'ACTIVE', 'Pacific/Honolulu', 'America/New_York')`,
        [metricTenant],
      );
      await admin.query(
        `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status) VALUES
           ($2, $1, 'origin', 'Origin', 'ACTIVE'),
           ($3, $1, 'later', 'Later', 'ACTIVE')`,
        [metricTenant, metricBranch, metricOther],
      );
      await admin.query(
        `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
           ($1, $2, 'Finance'),
           ($3, $4, 'Main admin'),
           ($5, $6, 'Branch admin'),
           ($7, $8, 'Sending operator'),
           ($9, $9, 'Payout operator'),
           ($10, $10, 'Quiet operator'),
           ($11, $11, 'Moving operator')`,
        [
          metricFinanceUser, metricFinanceAuth, metricMainUser, metricMainAuth, metricBranchUser, metricBranchAuth,
          senderUser, senderAuth, payoutUser, quietUser, moverUser,
        ],
      );
      await admin.query(
        `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
        [metricFinanceUser],
      );
      await admin.query(
        `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
           ($1, $2, $3, $4, 'MAIN_AGENT_ADMIN'),
           ($5, $2, $3, $6, 'SUB_AGENT_ADMIN'),
           ($7, $2, $3, $8, 'OPERATOR'),
           ($9, $2, $3, $10, 'OPERATOR'),
           ($11, $2, $3, $12, 'OPERATOR'),
           ($13, $2, $3, $14, 'OPERATOR')`,
        [
          metricMainMembership, metricTenant, metricBranch, metricMainUser,
          metricBranchMembership, metricBranchUser,
          senderMembership, senderUser,
          payoutMembership, payoutUser,
          quietMembership, quietUser,
          moverMembership, moverUser,
        ],
      );
      await admin.query(
        `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
           ($1, $3, 'HID-S', 'Hidden', 'Sender'),
           ($2, $3, 'HID-R', 'Quiet', 'Receiver')`,
        [senderCustomer, receiverCustomer, metricTenant],
      );
      await admin.query(
        `INSERT INTO app.customer_documents (
           main_agent_id, customer_id, document_type, issuing_country, expiry_date, document_number,
           object_key, file_name, content_type, byte_size, bytes_received, scan_status, review_status, actor_user_id
         ) VALUES (
           $1, $2, 'PASSPORT', 'US', DATE '2030-12-31', 'ZZDOC88421', 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
           'passport.pdf', 'application/pdf', 10, true, 'CLEAN', 'APPROVED', $3
         )`,
        [metricTenant, senderCustomer, senderUser],
      );
      await admin.query(
        `INSERT INTO app.receipts (main_agent_id, currency_code, amount_minor, reference, received_at)
         VALUES ($1, 'USD', 1, 'RCPT-SECRET-LINK', clock_timestamp())`,
        [metricTenant],
      );
      await moneyOk(await database.finance.topUp({
        actorUserId: metricFinanceUser,
        mainAgentId: metricTenant,
        amountMinor: 1000000n,
        currencyCode: "USD",
        idempotencyKey: "dash-metric-topup",
      }), "metric-topup");
      for (const branch of [metricBranch, metricOther]) {
        await moneyOk(await database.authorization.setBranchCap({
          actorUserId: metricMainUser,
          subAgentId: branch,
          amountMinor: 1000000n,
          currencyCode: "USD",
        }), `metric-cap-${branch}`);
      }
      await insertRemittance(admin, paidRemit, "TR-SECRET-4000", 4000, 250, "DRAFT", false);
      await moneyOk(await database.finance.reserve({
        actorUserId: senderUser,
        remittanceId: paidRemit,
        idempotencyKey: "dash-reserve",
      }), "reserve");
      await moneyOk(await database.finance.capture({
        actorUserId: senderUser,
        remittanceId: paidRemit,
        idempotencyKey: "dash-capture",
      }), "capture");
      await moneyOk(await database.finance.recordPayout({
        actorUserId: senderUser,
        remittanceId: paidRemit,
        idempotencyKey: "dash-payout",
      }), "payout");
      await admin.query(
        `INSERT INTO app.remittance_agent_participations
           (main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
         VALUES ($1, $2, $3, $4, 'PAYOUT', clock_timestamp())`,
        [metricTenant, paidRemit, payoutMembership, metricBranch],
      );
      await insertRemittance(admin, reviewedRemit, "TR-REVIEW", 7777, 0, "DRAFT", true);
      await insertRemittance(admin, complianceRemit, "TR-HOLD", 6666, 0, "PENDING_COMPLIANCE", false);
      await admin.query(
        `INSERT INTO app.remittance_agent_participations
           (main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
         VALUES ($1, $2, $3, $4, 'SEND', clock_timestamp())`,
        [metricTenant, complianceRemit, senderMembership, metricBranch],
      );
      await insertRemittance(admin, failedRemit, "TR-FAIL", 5555, 0, "FAILED", false);
      await insertRemittance(admin, euroRemit, "TR-EUR", 99999, 0, "PAID", false, "EUR");
      await admin.query(
        `INSERT INTO app.remittance_agent_participations
           (main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
         VALUES ($1, $2, $3, $4, 'SEND', clock_timestamp())`,
        [metricTenant, euroRemit, senderMembership, metricBranch],
      );
      await admin.query(
        `INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, 'record_payout', 'remittance', $3, '{}'::jsonb)`,
        [metricTenant, senderUser, euroRemit],
      );

      const branchToken = await sign(metricBranchAuth);
      const senderToken = await sign(senderAuth);
      const mainToken = await sign(metricMainAuth);
      const first = await getDashboard(app, branchToken, metricBranchMembership);
      assert.equal(first.statusCode, 200, first.raw);
      assert.equal(first.body.reporting.timezone, "America/New_York");
      assert.notEqual(first.body.reporting.timezone, "Pacific/Honolulu");
      assert.equal(first.body.summary.completedSends.label, "Completed sends");
      assert.equal(first.body.summary.completedSends.today?.count, 1);
      assert.equal(first.body.summary.completedSends.today?.principalMinor, "4000");
      assert.equal(first.body.summary.completedSends.month?.principalMinor, "4000");
      assert.equal(first.body.summary.reversals.today?.principalMinor, "0");
      assertPrivate(first.raw);
      const senderRow = first.body.rows?.items.find((item) => item.membershipId === senderMembership);
      assert.equal(senderRow?.completedSends.today?.count, 1);
      assert.equal(senderRow?.completedSends.today?.principalMinor, "4000");
      const payoutRow = first.body.rows?.items.find((item) => item.membershipId === payoutMembership);
      assert.equal(payoutRow?.completedSends.today?.count, 0);
      const quietRow = first.body.rows?.items.find((item) => item.membershipId === quietMembership);
      assert.equal(quietRow?.completedSends.month?.principalMinor, "0");

      const own = await getDashboard(app, senderToken, senderMembership);
      assert.equal(own.statusCode, 200);
      assert.equal("rows" in own.body, false);
      assert.equal(own.body.summary.completedSends.today?.principalMinor, "4000");
      assertPrivate(own.raw);
      const deniedTeam = await getDashboard(app, senderToken, senderMembership, "?report=branch_team");
      assert.equal(deniedTeam.statusCode, 403);
      const deniedBranch = await getDashboard(app, branchToken, metricBranchMembership, `?subAgentId=${metricOther}`);
      assert.equal(deniedBranch.statusCode, 403);

      await place(admin, todayRemit, "TR-TODAY", 222, "today");
      await place(admin, yesterdayRemit, "TR-YESTERDAY", 111, "before-today");
      await place(admin, priorMonthRemit, "TR-PRIOR", 333, "before-month");
      const bounds = await admin.query<{ before_today_in_month: boolean }>(
        `SELECT (
           (
             (date_trunc('day', timezone('America/New_York', clock_timestamp())) AT TIME ZONE 'America/New_York')
             - interval '1 second'
           ) >= (
             date_trunc('month', timezone('America/New_York', clock_timestamp())) AT TIME ZONE 'America/New_York'
           )
         ) AS before_today_in_month`,
      );
      const yesterdayInMonth = bounds.rows[0]?.before_today_in_month === true;
      const afterBounds = await getDashboard(app, branchToken, metricBranchMembership);
      assert.equal(afterBounds.body.summary.completedSends.today?.count, 2);
      assert.equal(afterBounds.body.summary.completedSends.today?.principalMinor, "4222");
      assert.equal(afterBounds.body.summary.completedSends.month?.count, yesterdayInMonth ? 3 : 2);
      assert.equal(afterBounds.body.summary.completedSends.month?.principalMinor, yesterdayInMonth ? "4333" : "4222");
      assertPrivate(afterBounds.raw);

      await moneyOk(await database.finance.reverse({
        actorUserId: metricFinanceUser,
        remittanceId: paidRemit,
        idempotencyKey: "dash-reverse",
      }), "reverse");
      const reversed = await getDashboard(app, branchToken, metricBranchMembership);
      assert.equal(reversed.body.summary.completedSends.today?.principalMinor, "4222");
      assert.equal(reversed.body.summary.completedSends.month?.principalMinor, yesterdayInMonth ? "4333" : "4222");
      assert.equal(reversed.body.summary.reversals.today?.count, 1);
      assert.equal(reversed.body.summary.reversals.today?.principalMinor, "4000");
      assert.equal(reversed.body.summary.reversals.month?.principalMinor, "4000");

      await admin.query(`UPDATE app.memberships SET access_status = 'DISABLED' WHERE id = $1`, [senderMembership]);
      const disabled = await getDashboard(app, branchToken, metricBranchMembership);
      const disabledRow = disabled.body.rows?.items.find((item) => item.membershipId === senderMembership);
      assert.ok(disabledRow);
      assert.equal(disabledRow.availableToSend.state, "disabled");
      assert.equal(disabledRow.availableToSend.amountMinor, null);
      assert.equal(disabledRow.completedSends.month?.principalMinor, yesterdayInMonth ? "4333" : "4222");
      const disabledCaller = await getDashboard(app, senderToken, senderMembership);
      assert.equal(disabledCaller.statusCode, 403);

      await place(admin, movedRemit, "TR-MOVED", 555, "now");
      await admin.query(`UPDATE app.memberships SET sub_agent_id = $2 WHERE id = $1`, [moverMembership, metricOther]);
      const participation = await admin.query<{ sub_agent_id: string }>(
        `SELECT sub_agent_id::text FROM app.remittance_agent_participations
         WHERE remittance_id = $1 AND side = 'SEND'`,
        [movedRemit],
      );
      assert.equal(participation.rows[0]?.sub_agent_id, metricOther);
      const origin = await getDashboard(app, branchToken, metricBranchMembership);
      const movedOnOrigin = origin.body.rows?.items.find((item) => item.membershipId === moverMembership);
      assert.equal(movedOnOrigin?.completedSends.today?.principalMinor, "555");
      assert.equal(movedOnOrigin?.availableToSend.limitingReason, "transferred");
      assert.equal(origin.body.summary.completedSends.today?.principalMinor, "4777");
      const later = await getDashboard(app, mainToken, metricMainMembership);
      const laterBranch = later.body.rows?.items.find((item) => item.subAgentId === metricOther);
      assert.equal(laterBranch?.completedSends.today?.principalMinor, "0");
    } finally {
      await app.close();
      await database.disconnect();
      await admin.end();
    }
  });
});

async function reset(admin: pg.Client): Promise<void> {
  await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
  await admin.query(
    `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
     VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
  );
}

async function insertRemittance(
  admin: pg.Client,
  id: string,
  reference: string,
  source: number,
  fee: number,
  status: string,
  reviewed: boolean,
  currency = "USD",
): Promise<void> {
  await admin.query(
    `INSERT INTO app.remittances (
       id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
       source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
       sender_given_name, sender_family_name, receiver_given_name, receiver_family_name, reviewed_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::app.remittance_status,
       'Hidden Sender', 'Ledger', 'Quiet Receiver', 'Ledger',
       CASE WHEN $11 THEN clock_timestamp() ELSE NULL END
     )`,
    [id, metricTenant, reference, senderCustomer, receiverCustomer, source, fee, source + fee, currency, status, reviewed],
  );
}

async function place(admin: pg.Client, id: string, reference: string, principal: number, when: "today" | "before-today" | "before-month" | "now"): Promise<void> {
  await insertRemittance(admin, id, reference, principal, 0, "PAID", false);
  await admin.query(
    `INSERT INTO app.remittance_agent_participations
       (main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
     VALUES ($1, $2, $3, $4, 'SEND', clock_timestamp())`,
    [metricTenant, id, when === "now" ? moverMembership : senderMembership, metricBranch],
  );
  const inserted = await admin.query<{ id: string }>(
    `INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, 'record_payout', 'remittance', $3, '{}'::jsonb)
     RETURNING id::text`,
    [metricTenant, senderUser, id],
  );
  const stamp = when === "today"
    ? "(date_trunc('day', timezone('America/New_York', clock_timestamp())) AT TIME ZONE 'America/New_York')"
    : when === "before-today"
      ? "(date_trunc('day', timezone('America/New_York', clock_timestamp())) AT TIME ZONE 'America/New_York') - interval '1 second'"
      : when === "before-month"
        ? "(date_trunc('month', timezone('America/New_York', clock_timestamp())) AT TIME ZONE 'America/New_York') - interval '1 second'"
        : "clock_timestamp()";
  await admin.query(`UPDATE app.audit_events SET recorded_at = ${stamp} WHERE id = $1`, [inserted.rows[0]?.id]);
}

function assertPrivate(raw: string): void {
  for (const secret of ["Hidden Sender", "Quiet Receiver", "ZZDOC88421", "RCPT-SECRET-LINK", "TR-SECRET", "passport.pdf"]) {
    assert.equal(raw.includes(secret), false, secret);
  }
  assert.equal(raw.toLowerCase().includes("receipt"), false);
  assert.equal(raw.toLowerCase().includes("document"), false);
}
