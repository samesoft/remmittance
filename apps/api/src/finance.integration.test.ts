import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "finance-integration-secret";

const tenant = "a5111111-1111-4111-8111-111111111111";
const branch = "a5111111-1111-4111-8111-111111111201";
const platformAuth = "a5111111-1111-4111-8111-1111111110f1";
const platformUser = "a5111111-1111-4111-8111-1111111110f2";
const mainAuth = "a5111111-1111-4111-8111-111111111011";
const mainUser = "a5111111-1111-4111-8111-111111111012";
const mainMembership = "a5111111-1111-4111-8111-111111111013";
const branchAdminAuth = "a5111111-1111-4111-8111-111111111021";
const branchAdminUser = "a5111111-1111-4111-8111-111111111022";
const branchAdminMembership = "a5111111-1111-4111-8111-111111111023";
const operatorAuth = "a5111111-1111-4111-8111-111111111031";
const operatorUser = "a5111111-1111-4111-8111-111111111032";
const operatorMembership = "a5111111-1111-4111-8111-111111111033";
const sender = "a5111111-1111-4111-8111-111111111501";
const receiver = "a5111111-1111-4111-8111-111111111502";
const spanRemit = "a5111111-1111-4111-8111-111111111621";
const captureRemit = "a5111111-1111-4111-8111-111111111601";
const rejectedRemit = "a5111111-1111-4111-8111-111111111602";
const repayRemit = "a5111111-1111-4111-8111-111111111631";
const raceTenant = "a5222222-2222-4222-8222-222222222222";
const raceBranch = "a5222222-2222-4222-8222-222222222201";
const raceUser = "a5222222-2222-4222-8222-222222222032";
const raceAuth = "a5222222-2222-4222-8222-222222222031";
const raceMembership = "a5222222-2222-4222-8222-222222222033";
const raceSender = "a5222222-2222-4222-8222-222222222501";
const raceReceiver = "a5222222-2222-4222-8222-222222222502";
const raceRemitA = "a5222222-2222-4222-8222-222222222611";
const raceRemitB = "a5222222-2222-4222-8222-222222222612";

type Position = {
  prepaidMinor: string;
  drawnMinor: string;
  branchHeadroomMinor?: string;
  operatorHeadroomMinor?: string;
  branchUsageMinor?: string;
  operatorUsageMinor?: string;
  openHoldsMinor: string;
  replayed: boolean;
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

test("financial commands post balanced entries and enforce headroom", { skip }, async () => {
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
    finance: database.finance,
  });
  const platformToken = await sign(platformAuth);
  const mainToken = await sign(mainAuth);
  const branchToken = await sign(branchAdminAuth);
  const operatorToken = await sign(operatorAuth);
  const racers: pg.Client[] = [];

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true)
       ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES
         ($1, 'harbor-fin', 'Harbor Finance'),
         ($2, 'race-fin', 'Race Finance')`,
      [tenant, raceTenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
         ($1, $3, 'market', 'Market'),
         ($2, $4, 'race', 'Race')`,
      [branch, raceBranch, tenant, raceTenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Platform Finance'),
         ($3, $4, 'Main Admin'),
         ($5, $6, 'Branch Admin'),
         ($7, $8, 'Operator'),
         ($9, $10, 'Race Operator')`,
      [
        platformUser,
        platformAuth,
        mainUser,
        mainAuth,
        branchAdminUser,
        branchAdminAuth,
        operatorUser,
        operatorAuth,
        raceUser,
        raceAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
      [platformUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $2, $3, $4, 'MAIN_ADMIN'),
         ($5, $2, $3, $6, 'BRANCH_ADMIN'),
         ($7, $2, $3, $8, 'OPERATOR'),
         ($9, $10, $11, $12, 'OPERATOR')`,
      [
        mainMembership,
        tenant,
        branch,
        mainUser,
        branchAdminMembership,
        branchAdminUser,
        operatorMembership,
        operatorUser,
        raceMembership,
        raceTenant,
        raceBranch,
        raceUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $3, 'FIN-S', 'Ada', 'Sender'),
         ($2, $3, 'FIN-R', 'Bea', 'Receiver'),
         ($4, $6, 'RACE-S', 'Cy', 'Sender'),
         ($5, $6, 'RACE-R', 'Dee', 'Receiver')`,
      [sender, receiver, tenant, raceSender, raceReceiver, raceTenant],
    );

    const credit = await app.inject({
      method: "PUT",
      url: `/main-agents/${tenant}/funding-facility`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 500000 },
    });
    assert.equal(credit.statusCode, 200);
    const branchCap = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branch}/limit`,
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { amountMinor: 200000 },
    });
    assert.equal(branchCap.statusCode, 200);
    const abovePolicy = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 250000 },
    });
    assert.equal(abovePolicy.statusCode, 409);
    const operatorCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 70000 },
    });
    assert.equal(operatorCap.statusCode, 200);
    const operatorTopUp = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "once" },
      payload: { amountMinor: 10000 },
    });
    assert.equal(operatorTopUp.statusCode, 403);

    const firstTopUp = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "once" },
      payload: { amountMinor: 10000 },
    });
    assert.equal(firstTopUp.statusCode, 200);
    assert.equal((firstTopUp.json() as Position).prepaidMinor, "10000");
    assert.equal((firstTopUp.json() as Position).replayed, false);
    const replayTopUp = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "once" },
      payload: { amountMinor: 10000 },
    });
    assert.equal(replayTopUp.statusCode, 200);
    assert.equal((replayTopUp.json() as Position).replayed, true);
    const journalsAfterReplay = await admin.query(
      `SELECT count(*)::int AS count FROM app.journal_entries
       WHERE main_agent_id = $1 AND kind = 'PREPAID_TOPUP'`,
      [tenant],
    );
    assert.equal(journalsAfterReplay.rows[0]?.count, 1);
    const conflictingKey = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "once" },
      payload: { amountMinor: 12000 },
    });
    assert.equal(conflictingKey.statusCode, 409);
    const journalsAfterConflict = await admin.query(
      `SELECT count(*)::int AS count FROM app.journal_entries
       WHERE main_agent_id = $1 AND kind = 'PREPAID_TOPUP'`,
      [tenant],
    );
    assert.equal(journalsAfterConflict.rows[0]?.count, 1);

    await insertRemittance(admin, spanRemit, tenant, "SPAN-250", 20000, 5000);
    const spanReserve = await app.inject({
      method: "POST",
      url: `/remittances/${spanRemit}/reservation`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "span-reserve" },
    });
    assert.equal(spanReserve.statusCode, 200);
    const spanCapture = await app.inject({
      method: "POST",
      url: `/remittances/${spanRemit}/capture`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "span-capture" },
    });
    assert.equal(spanCapture.statusCode, 200);
    const spanned = spanCapture.json() as Position;
    assert.equal(spanned.prepaidMinor, "0");
    assert.equal(spanned.drawnMinor, "15000");
    const creditCut = await app.inject({
      method: "PUT",
      url: `/main-agents/${tenant}/funding-facility`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { amountMinor: 10000 },
    });
    assert.equal(creditCut.statusCode, 409);
    const spanReverse = await app.inject({
      method: "POST",
      url: `/remittances/${spanRemit}/reversal`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "span-reverse" },
    });
    assert.equal(spanReverse.statusCode, 200);
    const restored = spanReverse.json() as Position;
    assert.equal(restored.prepaidMinor, "10000");
    assert.equal(restored.drawnMinor, "0");
    assert.equal(restored.branchUsageMinor, "0");
    assert.equal(restored.operatorUsageMinor, "0");
    const split = await admin.query(
      `SELECT e.kind, a.kind AS account, l.debit_minor::text AS debit, l.credit_minor::text AS credit
       FROM app.journal_lines l
       JOIN app.journal_entries e ON e.id = l.journal_entry_id
       JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
       WHERE e.remittance_id = $1
       ORDER BY e.posted_at, a.kind::text, l.debit_minor`,
      [spanRemit],
    );
    const captureLines = split.rows.filter((row) => row.kind === "TRANSFER_DEBIT");
    const reversalLines = split.rows.filter((row) => row.kind === "REVERSAL");
    assert.deepEqual(
      captureLines.map((row) => [row.account, row.debit, row.credit]),
      [
        ["CLEARING", "0", "15000"],
        ["CLEARING", "10000", "0"],
        ["CREDIT_RECEIVABLE", "15000", "0"],
        ["PREPAID", "0", "10000"],
      ],
    );
    assert.deepEqual(
      reversalLines.map((row) => [row.account, row.debit, row.credit]),
      [
        ["CLEARING", "0", "10000"],
        ["CLEARING", "15000", "0"],
        ["CREDIT_RECEIVABLE", "0", "15000"],
        ["PREPAID", "10000", "0"],
      ],
    );

    const fill = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "fill" },
      payload: { amountMinor: 90000 },
    });
    assert.equal(fill.statusCode, 200);
    assert.equal((fill.json() as Position).prepaidMinor, "100000");

    await insertRemittance(admin, captureRemit, tenant, "CAP-600", 58000, 2000);
    const reserved = await app.inject({
      method: "POST",
      url: `/remittances/${captureRemit}/reservation`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "cap-reserve" },
    });
    assert.equal(reserved.statusCode, 200);
    const captured = await app.inject({
      method: "POST",
      url: `/remittances/${captureRemit}/capture`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "cap-capture" },
    });
    assert.equal(captured.statusCode, 200);
    const position = captured.json() as Position;
    assert.equal(position.prepaidMinor, "40000");
    assert.equal(position.drawnMinor, "0");
    assert.equal(position.branchHeadroomMinor, "140000");
    assert.equal(position.operatorHeadroomMinor, "10000");
    assert.equal(position.branchUsageMinor, "60000");
    assert.equal(position.operatorUsageMinor, "60000");
    const belowOperator = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 50000 },
    });
    assert.equal(belowOperator.statusCode, 409);
    const belowBranch = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branch}/limit`,
      headers: { authorization: `Bearer ${mainToken}` },
      payload: { amountMinor: 50000 },
    });
    assert.equal(belowBranch.statusCode, 409);

    await insertRemittance(admin, rejectedRemit, tenant, "REJ-150", 14000, 1000);
    const rejected = await app.inject({
      method: "POST",
      url: `/remittances/${rejectedRemit}/reservation`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "reject-150" },
    });
    assert.equal(rejected.statusCode, 409);
    const openHolds = await admin.query(
      `SELECT count(*)::int AS count FROM app.funding_holds
       WHERE main_agent_id = $1 AND status = 'OPEN'`,
      [tenant],
    );
    assert.equal(openHolds.rows[0]?.count, 0);

    const payout = await app.inject({
      method: "POST",
      url: `/remittances/${captureRemit}/payout`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "cap-payout" },
    });
    assert.equal(payout.statusCode, 200);
    const afterPayout = payout.json() as Position;
    assert.equal(afterPayout.branchHeadroomMinor, "140000");
    assert.equal(afterPayout.operatorHeadroomMinor, "10000");
    const extraTopUp = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "after-payout" },
      payload: { amountMinor: 5000 },
    });
    assert.equal(extraTopUp.statusCode, 200);
    const afterExtra = extraTopUp.json() as Position;
    assert.equal(afterExtra.prepaidMinor, "45000");
    const usageAfterTopUp = await admin.query(
      `SELECT app.finance_snapshot($1::uuid, $2::uuid, $3::uuid) AS snapshot`,
      [tenant, branch, operatorMembership],
    );
    const snapshot = usageAfterTopUp.rows[0]?.snapshot as Position;
    assert.equal(snapshot.branchHeadroomMinor, "140000");
    assert.equal(snapshot.operatorHeadroomMinor, "10000");
    assert.equal(snapshot.branchUsageMinor, "60000");

    const raisedCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchToken}` },
      payload: { amountMinor: 200000 },
    });
    assert.equal(raisedCap.statusCode, 200);
    await insertRemittance(admin, repayRemit, tenant, "REPAY-500", 50000, 0);
    const repayReserve = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/reservation`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "repay-reserve" },
    });
    assert.equal(repayReserve.statusCode, 200);
    const repayCapture = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/capture`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "repay-capture" },
    });
    assert.equal(repayCapture.statusCode, 200);
    const drawnCapture = repayCapture.json() as Position;
    assert.equal(drawnCapture.prepaidMinor, "0");
    assert.equal(drawnCapture.drawnMinor, "5000");
    const operatorRepay = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/repayments`,
      headers: { authorization: `Bearer ${operatorToken}`, "idempotency-key": "repay-once" },
      payload: { amountMinor: 5000, reference: "RCPT-1" },
    });
    assert.equal(operatorRepay.statusCode, 403);
    const repayment = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/repayments`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "repay-once" },
      payload: { amountMinor: 5000, reference: "RCPT-1" },
    });
    assert.equal(repayment.statusCode, 200);
    assert.equal((repayment.json() as Position).drawnMinor, "0");
    assert.equal((repayment.json() as Position).prepaidMinor, "0");
    const replayRepay = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/repayments`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "repay-once" },
      payload: { amountMinor: 5000, reference: "RCPT-1" },
    });
    assert.equal(replayRepay.statusCode, 200);
    assert.equal((replayRepay.json() as Position).replayed, true);
    const secondAllocation = await app.inject({
      method: "POST",
      url: `/remittances/${repayRemit}/repayments`,
      headers: { authorization: `Bearer ${platformToken}`, "idempotency-key": "repay-again" },
      payload: { amountMinor: 5000, reference: "RCPT-1" },
    });
    assert.equal(secondAllocation.statusCode, 409);
    const allocations = await admin.query(
      `SELECT count(*)::int AS count
       FROM app.receipt_allocations a
       JOIN app.receipts r ON r.id = a.receipt_id
       WHERE r.main_agent_id = $1 AND r.reference = 'RCPT-1'`,
      [tenant],
    );
    assert.equal(allocations.rows[0]?.count, 1);

    const reconciled = await admin.query(
      `SELECT
         (SELECT COALESCE(SUM(l.debit_minor - l.credit_minor), 0)
          FROM app.journal_lines l
          JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
          WHERE a.main_agent_id = $1 AND a.kind = 'PREPAID')::text AS prepaid,
         (SELECT COALESCE(SUM(l.debit_minor - l.credit_minor), 0)
          FROM app.journal_lines l
          JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
          WHERE a.main_agent_id = $1 AND a.kind = 'CREDIT_RECEIVABLE')::text AS drawn,
         (SELECT COALESCE(SUM(amount_minor), 0)
          FROM app.funding_holds
          WHERE main_agent_id = $1 AND status = 'OPEN')::text AS holds,
         (
           (SELECT COALESCE(SUM(amount_minor), 0)
            FROM app.funding_holds
            WHERE main_agent_id = $1 AND sub_agent_id = $2 AND status = 'CAPTURED')
           -
           (SELECT COALESCE(SUM(a.amount_minor), 0)
            FROM app.receipt_allocations a
            JOIN app.funding_holds h ON h.id = a.funding_hold_id
            WHERE h.main_agent_id = $1 AND h.sub_agent_id = $2 AND h.status = 'CAPTURED')
         )::text AS usage,
         app.finance_snapshot($1::uuid, $2::uuid, $3::uuid) AS snapshot
       `,
      [tenant, branch, operatorMembership],
    );
    const books = reconciled.rows[0];
    const live = books?.snapshot as Position;
    assert.equal(live.prepaidMinor, books?.prepaid);
    assert.equal(live.drawnMinor, books?.drawn);
    assert.equal(live.openHoldsMinor, books?.holds);
    assert.equal(live.branchUsageMinor, books?.usage);
    assert.equal(live.operatorUsageMinor, books?.usage);
    const unbalanced = await admin.query(
      `SELECT journal_entry_id FROM app.journal_lines
       GROUP BY journal_entry_id
       HAVING SUM(debit_minor) <> SUM(credit_minor)`,
    );
    assert.equal(unbalanced.rows.length, 0);

    await admin.query("BEGIN");
    await admin.query("SET LOCAL ROLE app_runtime");
    await assert.rejects(
      admin.query(
        `INSERT INTO app.journal_entries (main_agent_id, currency_code, kind, posted_at)
         VALUES ($1, 'USD', 'PREPAID_TOPUP', clock_timestamp())`,
        [tenant],
      ),
      (error: { code?: string }) => error.code === "42501",
    );
    await admin.query("ROLLBACK");
    await admin.query("BEGIN");
    await admin.query("SET LOCAL ROLE app_runtime");
    await assert.rejects(
      admin.query(
        `UPDATE app.funding_facilities SET approved_credit_minor = 1 WHERE main_agent_id = $1`,
        [tenant],
      ),
      (error: { code?: string }) => error.code === "42501",
    );
    await admin.query("ROLLBACK");
    await admin.query("RESET ROLE");

    await admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
       VALUES ($1, $2, 'USD', 1000000)`,
      [raceTenant, raceBranch],
    );
    await admin.query(
      `INSERT INTO app.operator_limits
         (main_agent_id, sub_agent_id, membership_id, currency_code, cap_minor)
       VALUES ($1, $2, $3, 'USD', 1000000)`,
      [raceTenant, raceBranch, raceMembership],
    );
    await admin.query(`SELECT app.finance_top_up($1::uuid, $2::uuid, 10000::bigint, 'USD', 'race-topup')`, [
      platformUser,
      raceTenant,
    ]);
    await insertRemittance(admin, raceRemitA, raceTenant, "RACE-A", 7000, 1000, raceSender, raceReceiver);
    await insertRemittance(admin, raceRemitB, raceTenant, "RACE-B", 7000, 1000, raceSender, raceReceiver);
    const racerA = new pg.Client({ connectionString });
    const racerB = new pg.Client({ connectionString });
    racers.push(racerA, racerB);
    await racerA.connect();
    await racerB.connect();
    await racerA.query("SET ROLE app_runtime");
    await racerB.query("SET ROLE app_runtime");
    const race = await Promise.all([
      reserveOn(racerA, raceUser, raceRemitA, "race-a"),
      reserveOn(racerB, raceUser, raceRemitB, "race-b"),
    ]);
    assert.equal(
      race.filter((result) => result === "ok").length,
      1,
      race.join(" | "),
    );
    const raceHolds = await admin.query(
      `SELECT count(*)::int AS count, COALESCE(SUM(amount_minor), 0)::text AS amount
       FROM app.funding_holds WHERE main_agent_id = $1 AND status = 'OPEN'`,
      [raceTenant],
    );
    assert.equal(raceHolds.rows[0]?.count, 1);
    assert.equal(raceHolds.rows[0]?.amount, "8000");
  } finally {
    await Promise.all(racers.map((client) => client.end().catch(() => undefined)));
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});

async function insertRemittance(
  admin: pg.Client,
  id: string,
  mainAgentId: string,
  reference: string,
  source: number,
  fee: number,
  senderId = sender,
  receiverId = receiver,
): Promise<void> {
  await admin.query(
    `INSERT INTO app.remittances (
       id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
       source_amount_minor, fee_minor, total_debit_minor, currency_code, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'USD', 'DRAFT')`,
    [id, mainAgentId, reference, senderId, receiverId, source, fee, source + fee],
  );
}

async function reserveOn(
  client: pg.Client,
  actor: string,
  remittanceId: string,
  key: string,
): Promise<string> {
  try {
    await client.query("BEGIN");
    await client.query(`SELECT app.finance_reserve($1::uuid, $2::uuid, $3::text)`, [
      actor,
      remittanceId,
      key,
    ]);
    await client.query("COMMIT");
    return "ok";
  } catch (error) {
    await client.query("ROLLBACK");
    return error instanceof Error ? error.message : "fail";
  }
}
