import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createScriptedPayoutProvider } from "./payout-provider";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "sender-limits-secret";

const tenant = "c9111111-1111-4111-8111-111111111010";
const branch = "c9111111-1111-4111-8111-111111111011";
const operatorAUser = "c9111111-1111-4111-8111-111111111101";
const operatorAAuth = "c9111111-1111-4111-8111-111111111102";
const operatorAMembership = "c9111111-1111-4111-8111-111111111103";
const operatorBUser = "c9111111-1111-4111-8111-111111111111";
const operatorBAuth = "c9111111-1111-4111-8111-111111111112";
const operatorBMembership = "c9111111-1111-4111-8111-111111111113";
const financeUser = "c9111111-1111-4111-8111-111111111121";
const financeAuth = "c9111111-1111-4111-8111-111111111122";
const adminAUser = "c9111111-1111-4111-8111-111111111131";
const adminAAuth = "c9111111-1111-4111-8111-111111111132";
const adminBUser = "c9111111-1111-4111-8111-111111111141";
const adminBAuth = "c9111111-1111-4111-8111-111111111142";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("submission enforces sender limits without exposing another sender total", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const shared = {
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    customers: database.customers,
    finance: database.finance,
    transfers: database.transfers,
    sendingRules: database.sendingRules,
    callbackSecret: "sender-limits-callback",
    fakeVerifierEnabled: true,
  };
  const app = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("accepted") });
  const unknown = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("unknown") });
  const rejected = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("rejected") });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(`UPDATE app.currencies SET is_enabled = false WHERE code <> 'USD'`);
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status, sending_currency_code, compliance_timezone)
       VALUES ($1, 'limit-demo', 'Limit Demo', 'Limit Demo LLC', 'ACTIVE', 'USD', 'Africa/Nairobi')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status)
       VALUES ($1, $2, 'central', 'Central', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
       VALUES ($1, $2, 'USD', 5000000)`,
      [tenant, branch],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Operator A'), ($3, $4, 'Operator B'),
         ($5, $6, 'Finance'), ($7, $8, 'Admin A'), ($9, $10, 'Admin B')`,
      [
        operatorAUser, operatorAAuth, operatorBUser, operatorBAuth, financeUser, financeAuth,
        adminAUser, adminAAuth, adminBUser, adminBAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $3, $4, $5, 'OPERATOR'),
         ($2, $3, $4, $6, 'OPERATOR')`,
      [operatorAMembership, operatorBMembership, tenant, branch, operatorAUser, operatorBUser],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES
         ($1, 'PLATFORM_FINANCE'), ($2, 'PLATFORM_ADMIN'), ($3, 'PLATFORM_ADMIN')`,
      [financeUser, adminAUser, adminBUser],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (main_agent_id, status, approved_legal_name, approved_at)
       VALUES ($1, 'APPROVED', 'Limit Demo LLC', clock_timestamp())`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.receipt_issuer_versions (
         main_agent_id, outlet_sub_agent_id, receipt_type, version_number, status,
         show_legal_name, show_trading_name, show_issuer_address, show_outlet_name, show_outlet_address,
         registration_codes, created_by, published_by, published_at
       ) VALUES
         ($1, $2, 'SEND', 1, 'PUBLISHED', true, false, false, true, false, '{}', $3, $4, clock_timestamp()),
         ($1, $2, 'PAYOUT', 1, 'PUBLISHED', true, false, false, true, false, '{}', $3, $4, clock_timestamp())`,
      [tenant, branch, adminAUser, adminBUser],
    );
    async function publishRule(region: string | null, singleMode: string, singleAmount: number | null, monthlyMode: string, monthlyAmount: number | null) {
      await admin.query(
        `INSERT INTO app.sending_rule_versions (
           main_agent_id, scope_country, scope_region, version_number, status,
           single_mode, single_amount_minor, monthly_mode, monthly_amount_minor,
           currency_code, timezone, effective_on, created_by, published_by, published_at
         ) VALUES (
           $1, 'US', $2, 1, 'PUBLISHED',
           $3, $4, $5, $6,
           'USD', 'Africa/Nairobi', DATE '2026-01-01', $7, $8, clock_timestamp()
         )`,
        [tenant, region, singleMode, singleAmount, monthlyMode, monthlyAmount, adminAUser, adminBUser],
      );
    }
    await publishRule(null, "SET_AMOUNT", 10000, "SET_AMOUNT", 9000);
    await publishRule("Region A", "INHERIT", null, "SET_AMOUNT", 5000);
    await publishRule("Region B", "INHERIT", null, "SET_AMOUNT", 3000);
    await publishRule("Region S", "SET_AMOUNT", 500, "SET_AMOUNT", 9000);
    await publishRule("Region T", "SET_AMOUNT", 500, "SET_AMOUNT", 1000);
    await publishRule("Region R", "SET_AMOUNT", 10000, "SET_AMOUNT", 1000);

    const tokenA = await sign(operatorAAuth);
    const tokenB = await sign(operatorBAuth);
    const tokenFinance = await sign(financeAuth);
    const tokenAdmin = await sign(adminBAuth);
    const authA = { authorization: `Bearer ${tokenA}`, "x-membership-id": operatorAMembership };
    const authB = { authorization: `Bearer ${tokenB}`, "x-membership-id": operatorBMembership };

    assert.equal((await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${tokenFinance}`, "idempotency-key": "limit-top-up" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    })).statusCode, 200);

    async function person(tokenHeaders: Record<string, string>, e164: string, givenName: string, familyName: string, region: string, reuse?: string) {
      const session = await app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers: tokenHeaders,
        payload: { purpose: "SEND", e164, givenName, familyName },
      });
      assert.equal(session.statusCode, 201, session.body);
      const decision = await app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers: tokenHeaders,
        payload: reuse ? { decision: "reuse", customerReference: reuse } : { decision: "create" },
      });
      assert.equal(decision.statusCode, 200, decision.body);
      const customer = decision.json() as { customerId: string; customerReference: string };
      await admin.query(
        `UPDATE app.customers SET residence_country = 'US', residence_region = $2 WHERE id = $1`,
        [customer.customerId, region],
      );
      return customer;
    }

    const maria = await person(authA, "+15551000001", "Maria", "Santos", "Region A");
    const beth = await person(authA, "+15551000002", "Beth", "Njeri", "Region A");
    const daniel = await person(authA, "+15551000003", "Daniel", "Owens", "Region A");
    const singleSender = await person(authA, "+15551000004", "Sara", "Single", "Region S");
    const bothSender = await person(authA, "+15551000005", "Both", "Triggers", "Region T");
    const raceSender = await person(authA, "+15551000006", "Race", "Sender", "Region R");
    await person(authB, "+15551000006", "Race", "Sender", "Region R", raceSender.customerReference);
    const rolloverSender = await person(authA, "+15551000007", "Eve", "Month", "Region A");
    const movedSender = await person(authA, "+15551000008", "Imani", "Moved", "Region A");
    const timeoutSender = await person(authA, "+15551000009", "Tara", "Timeout", "Region A");
    const receiver = await person(authA, "+15551000010", "Nora", "Diaz", "Region A");
    await admin.query(
      `INSERT INTO app.customer_sending_limits (
         main_agent_id, customer_id, version_number, status, single_mode, monthly_mode, monthly_amount_minor,
         reason, effective_on, created_by, published_by, published_at
       ) VALUES (
         $1, $2, 1, 'PUBLISHED', 'NONE', 'SET_AMOUNT', 2000,
         'Example stricter monthly limit', DATE '2026-01-01', $3, $4, clock_timestamp()
       )`,
      [tenant, daniel.customerId, adminAUser, adminBUser],
    );

    async function prepare(senderId: string, amount: number, key: string, headers = authA, purpose = true) {
      const draft = await app.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...headers, "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: senderId, receiverCustomerId: receiver.customerId, sourceAmountMinor: amount, feeMinor: 0 },
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const id = (draft.json() as { id: string }).id;
      if (purpose) {
        await admin.query(
          `UPDATE app.remittances
           SET purpose_code = 'FAMILY_SUPPORT', purpose_label = 'Family support'
           WHERE id = $1`,
          [id],
        );
      }
      assert.equal((await app.inject({ method: "POST", url: `/transfers/${id}/review`, headers })).statusCode, 200);
      assert.equal((await app.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...headers, "idempotency-key": `${key}-commit` },
      })).statusCode, 200);
      return id;
    }

    async function submit(id: string, key: string, headers = authA, extra: Record<string, unknown> = {}) {
      const first = await app.inject({
        method: "POST",
        url: `/transfers/${id}/submission`,
        headers: { ...headers, "idempotency-key": key },
        payload: { ...extra, confirmReview: false },
      });
      const body = first.json() as { confirmationRequired?: boolean };
      if (body.confirmationRequired === true) {
        return app.inject({
          method: "POST",
          url: `/transfers/${id}/submission`,
          headers: { ...headers, "idempotency-key": `${key}-confirm` },
          payload: { ...extra, confirmReview: true },
        });
      }
      return first;
    }

    const mariaFirst = await prepare(maria.customerId, 4200, "maria-4200");
    const mariaFirstSubmit = await submit(mariaFirst, "maria-4200-submit");
    assert.equal(mariaFirstSubmit.statusCode, 200, mariaFirstSubmit.body);
    assert.equal(mariaFirstSubmit.json().status, "PAYOUT_PENDING");
    const mariaSecond = await prepare(maria.customerId, 800, "maria-800");
    const mariaPass = await submit(mariaSecond, "maria-800-submit", authA, { monthlyEffectiveMinor: 1, priorCountedMinor: 0 });
    assert.equal(mariaPass.statusCode, 200, mariaPass.body);
    assert.equal(mariaPass.json().status, "PAYOUT_PENDING");
    assert.equal("priorCountedMinor" in (mariaPass.json() as object), false);
    const mariaEvaluation = await app.inject({
      method: "GET",
      url: `/transfers/${mariaSecond}/sender-limit-evaluation`,
      headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(mariaEvaluation.statusCode, 200, mariaEvaluation.body);
    assert.equal(mariaEvaluation.json().priorCountedMinor, 4200);
    assert.equal(mariaEvaluation.json().principalMinor, 800);
    assert.equal(mariaEvaluation.json().projectedTotalMinor, 5000);
    assert.equal(mariaEvaluation.json().monthlyEffectiveMinor, 5000);
    assert.equal(mariaEvaluation.json().outcome, "PASS");
    assert.deepEqual(mariaEvaluation.json().triggers, []);
    assert.equal((await app.inject({
      method: "GET",
      url: `/transfers/${mariaSecond}/sender-limit-evaluation`,
      headers: authA,
    })).statusCode, 404);

    const bethFirst = await prepare(beth.customerId, 4200, "beth-4200");
    assert.equal((await submit(bethFirst, "beth-4200-submit")).json().status, "PAYOUT_PENDING");
    const bethSecond = await prepare(beth.customerId, 801, "beth-801");
    const bethReview = await submit(bethSecond, "beth-801-submit", authA, { outcome: "PASS", monthlyEffectiveMinor: 999999 });
    assert.equal(bethReview.statusCode, 200, bethReview.body);
    assert.equal(bethReview.json().status, "PENDING_COMPLIANCE");
    assert.equal(bethReview.json().notice, "Pending compliance review");
    assert.equal("idempotencyKey" in (bethReview.json() as object), false);
    assert.equal(bethReview.body.includes("4200"), false);
    const bethEvaluation = await app.inject({
      method: "GET",
      url: `/transfers/${bethSecond}/sender-limit-evaluation`,
      headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(bethEvaluation.json().projectedTotalMinor, 5001);
    assert.deepEqual(bethEvaluation.json().triggers, ["MONTHLY"]);
    const bethCase = await admin.query<{ triggers: string[]; count: number }>(
      `SELECT triggers, (SELECT count(*)::int FROM app.compliance_cases WHERE remittance_id = $1) AS count
       FROM app.compliance_cases WHERE remittance_id = $1`,
      [bethSecond],
    );
    assert.equal(bethCase.rows[0]?.count, 1);
    assert.deepEqual(bethCase.rows[0]?.triggers, ["MONTHLY"]);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.outbox_events WHERE remittance_id = $1`, [bethSecond]), 0);
    const payout = await app.inject({ method: "GET", url: `/transfers/${bethSecond}/payout`, headers: authB });
    assert.equal(payout.statusCode, 404);
    const dispatch = await app.inject({ method: "POST", url: `/transfers/${bethSecond}/dispatch`, headers: authA });
    assert.equal(dispatch.json().claimed, false);
    const receipt = await app.inject({ method: "GET", url: `/transfers/${bethSecond}`, headers: authA });
    assert.equal(receipt.statusCode, 200, receipt.body);
    assert.equal(receipt.json().notice, "Pending compliance review");
    assert.equal(receipt.body.includes("4200"), false);
    assert.equal((await app.inject({ method: "GET", url: `/transfers/${bethSecond}`, headers: authB })).statusCode, 404);
    const hiddenHistory = await app.inject({
      method: "GET",
      url: `/customers/${beth.customerId}/transfers`,
      headers: authB,
    });
    assert.equal(hiddenHistory.statusCode, 404);

    const danielTransfer = await prepare(daniel.customerId, 2100, "daniel-2100");
    const danielReview = await submit(danielTransfer, "daniel-2100-submit");
    assert.equal(danielReview.json().status, "PENDING_COMPLIANCE");
    const danielEvaluation = await app.inject({
      method: "GET",
      url: `/transfers/${danielTransfer}/sender-limit-evaluation`,
      headers: { authorization: `Bearer ${tokenAdmin}` },
    });
    assert.equal(danielEvaluation.json().monthlyEffectiveMinor, 2000);
    assert.equal(danielEvaluation.json().projectedTotalMinor, 2100);
    assert.equal(danielEvaluation.json().individualVersion, 1);
    assert.deepEqual(danielEvaluation.json().triggers, ["MONTHLY"]);

    const singleTransfer = await prepare(singleSender.customerId, 501, "single-501");
    assert.equal((await submit(singleTransfer, "single-501-submit")).json().status, "PENDING_COMPLIANCE");
    assert.deepEqual((await evaluation(app, tokenAdmin, singleTransfer)).triggers, ["SINGLE"]);

    const bothFirst = await prepare(bothSender.customerId, 500, "both-500");
    assert.equal((await submit(bothFirst, "both-500-submit")).json().status, "PAYOUT_PENDING");
    const bothSecond = await prepare(bothSender.customerId, 600, "both-600");
    assert.equal((await submit(bothSecond, "both-600-submit")).json().status, "PENDING_COMPLIANCE");
    assert.deepEqual((await evaluation(app, tokenAdmin, bothSecond)).triggers, ["SINGLE", "MONTHLY"]);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.compliance_cases WHERE remittance_id = $1`, [bothSecond]), 1);

    const raceOne = await prepare(raceSender.customerId, 600, "race-a", authA);
    const raceTwo = await prepare(raceSender.customerId, 600, "race-b", authB);
    const raced = await Promise.all([
      submit(raceOne, "race-a-submit", authA),
      submit(raceTwo, "race-b-submit", authB),
    ]);
    assert.deepEqual(raced.map((result) => result.statusCode).sort(), [200, 200]);
    const raceStatuses = raced.map((result) => result.json().status).sort();
    assert.deepEqual(raceStatuses, ["PAYOUT_PENDING", "PENDING_COMPLIANCE"]);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id IN ($1, $2)`, [raceOne, raceTwo]), 2);
    assert.equal(Number((await admin.query(
      `SELECT COALESCE(SUM(principal_minor), 0) AS total
       FROM app.sender_usage_entries WHERE remittance_id IN ($1, $2)`,
      [raceOne, raceTwo],
    )).rows[0]?.total), 1200);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.outbox_events WHERE remittance_id IN ($1, $2)`, [raceOne, raceTwo]), 1);

    const previous = await admin.query<{ id: string }>(
      `INSERT INTO app.remittances (
         main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
         sender_given_name, sender_family_name, receiver_given_name, receiver_family_name,
         provider_resolution, actor_user_id, purpose_code, purpose_label
       ) VALUES (
         $1, 'TRF-PRIOR-MONTH', $2, $3,
         4900, 0, 4900, 'USD', 'PAYOUT_PENDING',
         'Eve', 'Month', 'Nora', 'Diaz',
         'SUBMITTED', $4, 'FAMILY_SUPPORT', 'Family support'
       ) RETURNING id`,
      [tenant, rolloverSender.customerId, receiver.customerId, operatorAUser],
    );
    await admin.query(
      `WITH month AS (
         INSERT INTO app.sender_usage_months (main_agent_id, sender_customer_id, month_start)
         VALUES (
           $1, $2,
           (date_trunc('month', timezone('Africa/Nairobi', clock_timestamp()))::date - interval '1 month')::date
         )
         RETURNING id
       )
       INSERT INTO app.sender_usage_entries (usage_month_id, remittance_id, principal_minor, status)
       SELECT id, $3, 4900, 'RESERVED' FROM month`,
      [tenant, rolloverSender.customerId, previous.rows[0]?.id],
    );
    const rolled = await prepare(rolloverSender.customerId, 800, "rollover-800");
    assert.equal((await submit(rolled, "rollover-800-submit")).json().status, "PAYOUT_PENDING");
    assert.equal((await evaluation(app, tokenAdmin, rolled)).priorCountedMinor, 0);

    const replayed = await submit(mariaSecond, "maria-800-submit");
    assert.equal(replayed.json().replayed, true);
    assert.equal((await submit(mariaSecond, "maria-800-other-key")).statusCode, 409);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1`, [mariaSecond]), 1);

    const missing = await prepare(receiver.customerId, 100, "missing-purpose", authA, false);
    assert.equal((await submit(missing, "missing-purpose-submit")).statusCode, 400);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1`, [missing]), 0);
    const other = await prepare(receiver.customerId, 100, "other-purpose", authA, false);
    assert.equal((await app.inject({
      method: "POST",
      url: `/transfers/${other}/purpose`,
      headers: authA,
      payload: { code: "OTHER" },
    })).statusCode, 400);
    await assert.rejects(admin.query(
      `UPDATE app.remittances SET purpose_code = 'OTHER', purpose_label = 'Other' WHERE id = $1`,
      [other],
    ));
    assert.equal((await submit(other, "other-purpose-submit")).statusCode, 400);

    const movedFirst = await prepare(movedSender.customerId, 4200, "moved-4200");
    assert.equal((await submit(movedFirst, "moved-4200-submit")).json().status, "PAYOUT_PENDING");
    await admin.query(`UPDATE app.customers SET residence_region = 'Region B' WHERE id = $1`, [movedSender.customerId]);
    const movedSecond = await prepare(movedSender.customerId, 100, "moved-100");
    assert.equal((await submit(movedSecond, "moved-100-submit")).json().status, "PENDING_COMPLIANCE");
    assert.equal((await evaluation(app, tokenAdmin, movedSecond)).priorCountedMinor, 4200);

    const timed = await prepare(timeoutSender.customerId, 1000, "timeout-1000");
    const timedSubmit = await submit(timed, "timeout-1000-submit");
    assert.equal(timedSubmit.json().status, "PAYOUT_PENDING");
    assert.equal((await unknown.inject({
      method: "POST",
      url: `/transfers/${timed}/dispatch`,
      headers: authA,
    })).statusCode, 200);
    assert.equal((await admin.query(`SELECT status FROM app.sender_usage_entries WHERE remittance_id = $1`, [timed])).rows[0]?.status, "RESERVED");
    const afterTimeout = await prepare(timeoutSender.customerId, 100, "timeout-next");
    assert.equal((await submit(afterTimeout, "timeout-next-submit")).json().status, "PAYOUT_PENDING");
    assert.equal((await evaluation(app, tokenAdmin, afterTimeout)).priorCountedMinor, 1000);
    const failed = await prepare(timeoutSender.customerId, 100, "failed-100");
    const failedSubmit = await submit(failed, "failed-100-submit");
    assert.equal((await rejected.inject({
      method: "POST",
      url: `/transfers/${failed}/dispatch`,
      headers: authA,
    })).statusCode, 200);
    assert.equal((await admin.query(`SELECT status FROM app.sender_usage_entries WHERE remittance_id = $1`, [failed])).rows[0]?.status, "RELEASED");
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1`, [failed]), 1);
    assert.equal(failedSubmit.json().idempotencyKey.length > 0, true);

    const cancelled = await app.inject({
      method: "POST",
      url: `/transfers/${bethSecond}/cancellation`,
      headers: { ...authA, "idempotency-key": "beth-cancel" },
    });
    assert.equal(cancelled.statusCode, 200, cancelled.body);
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.remittances WHERE id = $1`, [bethSecond])).rows[0]?.status, "CANCELLED");
    assert.equal((await admin.query(`SELECT status FROM app.sender_usage_entries WHERE remittance_id = $1`, [bethSecond])).rows[0]?.status, "RELEASED");
    assert.equal((await app.inject({
      method: "POST",
      url: `/transfers/${bethSecond}/cancellation`,
      headers: { ...authA, "idempotency-key": "beth-cancel-again" },
    })).statusCode, 409);
  } finally {
    await app.close();
    await unknown.close();
    await rejected.close();
    await database.disconnect();
    await admin.end();
  }
});

async function evaluation(app: ReturnType<typeof buildApp>, token: string, id: string) {
  const response = await app.inject({
    method: "GET",
    url: `/transfers/${id}/sender-limit-evaluation`,
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as { priorCountedMinor: number; triggers: string[] };
}

async function count(admin: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
  const result = await admin.query<{ count: number }>(sql, params);
  return result.rows[0]?.count ?? 0;
}
