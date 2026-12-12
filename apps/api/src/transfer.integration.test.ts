import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createScriptedPayoutProvider, signCallback } from "./payout-provider";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "transfer-integration-secret";
const callbackSecret = "transfer-callback-secret";

const tenant = "a7111111-1111-4111-8111-111111111111";
const branch = "a7111111-1111-4111-8111-111111111201";
const aminaUser = "a7111111-1111-4111-8111-111111111011";
const aminaAuth = "a7111111-1111-4111-8111-111111111012";
const aminaMembership = "a7111111-1111-4111-8111-111111111013";
const bashirUser = "a7111111-1111-4111-8111-111111111021";
const bashirAuth = "a7111111-1111-4111-8111-111111111022";
const bashirMembership = "a7111111-1111-4111-8111-111111111023";
const caraUser = "a7111111-1111-4111-8111-111111111031";
const caraAuth = "a7111111-1111-4111-8111-111111111032";
const caraMembership = "a7111111-1111-4111-8111-111111111033";
const danielUser = "a7111111-1111-4111-8111-111111111041";
const danielAuth = "a7111111-1111-4111-8111-111111111042";
const danielMembership = "a7111111-1111-4111-8111-111111111043";
const financeUser = "a7111111-1111-4111-8111-111111111091";
const financeAuth = "a7111111-1111-4111-8111-111111111092";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("transfer workflow keeps one payout and private history", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const authenticate = createRequestAuthenticator({
    secret,
    loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
  });
  const shared = {
    checkDatabase: () => database.check(),
    authenticate,
    customers: database.customers,
    finance: database.finance,
    transfers: database.transfers,
    callbackSecret,
    fakeVerifierEnabled: true,
  };
  const accepted = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("accepted") });
  const unknown = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("unknown") });
  const rejected = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("rejected") });
  const apps = [accepted, unknown, rejected];

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'harbor-transfers', 'Harbor')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'market', 'Market')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
       VALUES ($1, $2, 'USD', 5000000)`,
      [tenant, branch],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Amina'), ($3, $4, 'Bashir'), ($5, $6, 'Cara'),
         ($7, $8, 'Daniel'), ($9, $10, 'Fiona')`,
      [
        aminaUser, aminaAuth, bashirUser, bashirAuth, caraUser, caraAuth,
        danielUser, danielAuth, financeUser, financeAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $5, $6, $7, 'OPERATOR'),
         ($2, $5, $6, $8, 'OPERATOR'),
         ($3, $5, $6, $9, 'OPERATOR'),
         ($4, $5, $6, $10, 'OPERATOR')`,
      [
        aminaMembership, bashirMembership, caraMembership, danielMembership,
        tenant, branch, aminaUser, bashirUser, caraUser, danielUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
      [financeUser],
    );
    await admin.query(
      `UPDATE app.main_agents
       SET sending_currency_code = 'USD', compliance_timezone = 'Africa/Nairobi'
       WHERE id = $1`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, version_number, status, single_mode, monthly_mode,
         currency_code, timezone, effective_on, created_by, published_by, published_at
       ) VALUES (
         $1, 'US', 1, 'PUBLISHED', 'NO_THRESHOLD', 'NO_THRESHOLD',
         'USD', 'Africa/Nairobi', DATE '2026-01-01', $2, $3, clock_timestamp()
       )`,
      [tenant, aminaUser, bashirUser],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (main_agent_id, status, approved_legal_name, approved_at)
       VALUES ($1, 'APPROVED', 'Harbor', clock_timestamp())`,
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
      [tenant, branch, aminaUser, bashirUser],
    );

    const amina = await sign(aminaAuth);
    const bashir = await sign(bashirAuth);
    const cara = await sign(caraAuth);
    const daniel = await sign(danielAuth);
    const fiona = await sign(financeAuth);
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    function expectStatus(response: { statusCode: number; body: string }, code: number): void {
      assert.equal(response.statusCode, code, response.body);
    }

    async function verify(
      token: string,
      input: { purpose: "SEND" | "PAYOUT"; e164: string; givenName: string; familyName: string },
      decision: { decision: "create" | "reuse"; customerReference?: string },
    ): Promise<{ customerId: string; customerReference: string }> {
      const session = await accepted.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers: { ...auth(token), "content-type": "application/json" },
        payload: input,
      });
      expectStatus(session, 201);
      const approved = await accepted.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers: { ...auth(token), "content-type": "application/json" },
        payload: decision,
      });
      expectStatus(approved, 200);
      return approved.json() as { customerId: string; customerReference: string };
    }

    const maria = await verify(amina, {
      purpose: "SEND", e164: "+15551230001", givenName: "Maria", familyName: "Santos",
    }, { decision: "create" });
    const nora = await verify(amina, {
      purpose: "SEND", e164: "+15551230002", givenName: "Nora", familyName: "Diaz",
    }, { decision: "create" });
    await verify(bashir, {
      purpose: "SEND", e164: "+15551230001", givenName: "Maria", familyName: "Santos",
    }, { decision: "reuse", customerReference: maria.customerReference });
    await verify(bashir, {
      purpose: "PAYOUT", e164: "+15551230002", givenName: "Nora", familyName: "Diaz",
    }, { decision: "reuse", customerReference: nora.customerReference });
    await verify(cara, {
      purpose: "SEND", e164: "+15551230001", givenName: "Maria", familyName: "Santos",
    }, { decision: "reuse", customerReference: maria.customerReference });
    const danielCustomer = await verify(daniel, {
      purpose: "SEND", e164: "+15551230009", givenName: "Daniel", familyName: "Owens",
    }, { decision: "create" });

    const topped = await accepted.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(fiona), "content-type": "application/json", "idempotency-key": "fund-transfers" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    });
    expectStatus(topped, 200);

    async function history(token: string, customerId: string, query = ""): Promise<{
      count: number;
      totalSourceAmountMinor: number;
    }> {
      const response = await accepted.inject({
        method: "GET",
        url: `/customers/${customerId}/transfers${query}`,
        headers: auth(token),
      });
      expectStatus(response, 200);
      return response.json() as { count: number; totalSourceAmountMinor: number };
    }

    async function draft(token: string, amount: number, key: string) {
      const response = await accepted.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...auth(token), "content-type": "application/json", "idempotency-key": key },
        payload: {
          senderCustomerId: maria.customerId,
          receiverCustomerId: nora.customerId,
          sourceAmountMinor: amount,
          feeMinor: 0,
        },
      });
      expectStatus(response, 200);
      const created = response.json() as { id: string; transferReference: string; status: string };
      await admin.query(
        `UPDATE app.customers SET residence_country = 'US' WHERE main_agent_id = $1 AND residence_country IS NULL`,
        [tenant],
      );
      await admin.query(
        `UPDATE app.remittances
         SET purpose_code = 'FAMILY_SUPPORT', purpose_label = 'Family support'
         WHERE id = $1`,
        [created.id],
      );
      return created;
    }

    async function commit(token: string, id: string, key: string) {
      const reviewed = await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/review`,
        headers: auth(token),
      });
      expectStatus(reviewed, 200);
      const committed = await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...auth(token), "idempotency-key": key },
      });
      expectStatus(committed, 200);
    }

    const aminaDraft = await draft(amina, 10000, "draft-amina-100");
    assert.equal((await history(amina, maria.customerId)).count, 0);
    const reviewedOnly = await accepted.inject({
      method: "POST",
      url: `/transfers/${aminaDraft.id}/review`,
      headers: auth(amina),
    });
    expectStatus(reviewedOnly, 200);
    assert.equal((await history(amina, maria.customerId)).count, 0);
    const hiddenDraft = await accepted.inject({
      method: "GET",
      url: `/transfers/${aminaDraft.id}/draft`,
      headers: auth(bashir),
    });
    expectStatus(hiddenDraft, 404);
    await commit(amina, aminaDraft.id, "commit-amina-100");
    const aminaHistory = await history(amina, maria.customerId);
    assert.equal(aminaHistory.count, 1);
    assert.equal(aminaHistory.totalSourceAmountMinor, 10000);

    const caraDraft = await draft(cara, 3000, "draft-cara");
    assert.equal((await history(cara, maria.customerId)).count, 0);
    const caraParts = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE remittance_id = $1`,
      [caraDraft.id],
    );
    assert.equal(caraParts.rows[0]?.count, 0);

    const bashirDraft = await draft(bashir, 25000, "draft-bashir-250");
    await commit(bashir, bashirDraft.id, "commit-bashir-250");
    const bashirHistory = await history(bashir, maria.customerId);
    assert.equal(bashirHistory.count, 1);
    assert.equal(bashirHistory.totalSourceAmountMinor, 25000);
    assert.equal((await history(amina, maria.customerId)).totalSourceAmountMinor, 10000);
    const hiddenTransfer = await accepted.inject({
      method: "GET",
      url: `/transfers/${bashirDraft.id}`,
      headers: auth(amina),
    });
    expectStatus(hiddenTransfer, 404);
    const searched = await history(amina, maria.customerId, `?q=${bashirDraft.transferReference}`);
    assert.equal(searched.count, 0);
    assert.equal(searched.totalSourceAmountMinor, 0);

    const split = await draft(amina, 4000, "draft-split");
    await commit(amina, split.id, "commit-split");
    const splitSubmit = await accepted.inject({
      method: "POST",
      url: `/transfers/${split.id}/submission`,
      headers: { ...auth(amina), "idempotency-key": "submit-split" },
    });
    expectStatus(splitSubmit, 200);
    const preview = await accepted.inject({
      method: "GET",
      url: `/transfers/${split.id}/payout`,
      headers: auth(bashir),
    });
    expectStatus(preview, 200);
    const beforePayout = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE remittance_id = $1`,
      [split.id],
    );
    assert.equal(beforePayout.rows[0]?.count, 1);
    assert.equal((await history(bashir, nora.customerId)).count, 0);
    await admin.query(
      `INSERT INTO app.customer_documents (
         main_agent_id, customer_id, document_type, issuing_country, object_key,
         storage_bucket, file_name, content_type, byte_size, bytes_received,
         scan_status, review_status, recorded_legal_name, single_name_review,
         identity_given_name, identity_family_name, actor_user_id
       ) VALUES (
         $1, $2, 'NATIONAL_ID', 'KE', 'aabbccdd00112233445566778899aabb',
         'final', 'id.png', 'image/png', 8, true,
         'CLEAN', 'UNREVIEWED', 'Amina Hassan', false,
         'Amina', 'Hassan', $3
       )`,
      [tenant, nora.customerId, bashirUser],
    );
    await admin.query(
      `SELECT app.document_make_active(id) FROM app.customer_documents WHERE customer_id = $1`,
      [nora.customerId],
    );
    const corrected = await admin.query<{ given_name: string; family_name: string }>(
      `SELECT given_name, family_name FROM app.customers WHERE id = $1`,
      [nora.customerId],
    );
    assert.equal(corrected.rows[0]?.given_name, "Amina");
    assert.equal(corrected.rows[0]?.family_name, "Hassan");
    const frozenReceiver = await admin.query<{ receiver_given_name: string }>(
      `SELECT receiver_given_name FROM app.remittances WHERE id = $1`,
      [split.id],
    );
    assert.equal(frozenReceiver.rows[0]?.receiver_given_name, "Nora");
    const performed = await accepted.inject({
      method: "POST",
      url: `/transfers/${split.id}/payout`,
      headers: auth(bashir),
    });
    expectStatus(performed, 200);
    const afterPayout = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM app.remittance_agent_participations
       WHERE remittance_id = $1 AND side = 'PAYOUT'`,
      [split.id],
    );
    assert.equal(afterPayout.rows[0]?.count, 1);
    assert.equal((await history(bashir, nora.customerId)).count, 1);
    assert.equal((await history(amina, maria.customerId)).count, 2);

    await admin.query(`UPDATE app.customers SET given_name = 'Changed' WHERE id = $1`, [maria.customerId]);
    const receipt = await accepted.inject({
      method: "GET",
      url: `/transfers/${aminaDraft.id}`,
      headers: auth(amina),
    });
    expectStatus(receipt, 200);
    const receiptBody = receipt.json() as { senderName: string };
    assert.equal(receiptBody.senderName, "Maria Santos");
    assert.equal(receipt.body.includes("Changed"), false);

    const mobile = await accepted.inject({
      method: "POST",
      url: `/customers/${maria.customerId}/mobile-numbers`,
      headers: { ...auth(amina), "content-type": "application/json" },
      payload: { e164: "+15551230001", asActive: true },
    });
    expectStatus(mobile, 200);
    const moved = await accepted.inject({
      method: "POST",
      url: `/customers/${danielCustomer.customerId}/mobile-numbers/reassign`,
      headers: { ...auth(daniel), "content-type": "application/json" },
      payload: { e164: "+15551230001", asActive: true },
    });
    expectStatus(moved, 200);
    const danielHistory = await accepted.inject({
      method: "GET",
      url: `/customers/${maria.customerId}/transfers`,
      headers: auth(daniel),
    });
    expectStatus(danielHistory, 404);

    async function submit(token: string, id: string, key: string) {
      const response = await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/submission`,
        headers: { ...auth(token), "idempotency-key": key },
      });
      expectStatus(response, 200);
      return response.json() as { idempotencyKey: string; replayed?: boolean };
    }

    async function callback(
      app: typeof accepted,
      input: { eventId: string; idempotencyKey: string; outcome: "succeeded" | "failed" | "unknown"; amountMinor: number },
      signature?: string,
    ) {
      return app.inject({
        method: "POST",
        url: "/provider-callbacks/fake-payout",
        headers: {
          "content-type": "application/json",
          "x-provider-signature": signature ?? signCallback(callbackSecret, input),
        },
        payload: input,
      });
    }

    async function dispatch(app: typeof accepted, token: string, id: string) {
      const response = await app.inject({
        method: "POST",
        url: `/transfers/${id}/dispatch`,
        headers: auth(token),
      });
      expectStatus(response, 200);
      return response.json() as { claimed?: boolean; providerResolution?: string };
    }

    const firstSubmit = await submit(amina, aminaDraft.id, "submit-amina-100");
    const replaySubmit = await submit(amina, aminaDraft.id, "submit-amina-100");
    assert.equal(replaySubmit.replayed, true);
    assert.equal(replaySubmit.idempotencyKey, firstSubmit.idempotencyKey);
    const secondSubmit = await accepted.inject({
      method: "POST",
      url: `/transfers/${aminaDraft.id}/submission`,
      headers: { ...auth(amina), "idempotency-key": "submit-amina-100-again" },
    });
    expectStatus(secondSubmit, 409);
    const outbox = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.outbox_events WHERE remittance_id = $1`,
      [aminaDraft.id],
    );
    assert.equal(outbox.rows[0]?.count, 1);
    await dispatch(accepted, amina, aminaDraft.id);
    const again = await dispatch(accepted, amina, aminaDraft.id);
    assert.equal(again.claimed, false);
    const paid = await callback(accepted, {
      eventId: "evt-amina-100",
      idempotencyKey: firstSubmit.idempotencyKey,
      outcome: "succeeded",
      amountMinor: 10000,
    });
    expectStatus(paid, 200);
    const paidAgain = await callback(accepted, {
      eventId: "evt-amina-100",
      idempotencyKey: firstSubmit.idempotencyKey,
      outcome: "succeeded",
      amountMinor: 10000,
    });
    expectStatus(paidAgain, 200);
    const aminaJournals = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.journal_entries WHERE remittance_id = $1 AND kind <> 'REVERSAL'`,
      [aminaDraft.id],
    );
    assert.equal(aminaJournals.rows[0]?.count, 1);
    const aminaEvents = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.provider_events WHERE remittance_id = $1`,
      [aminaDraft.id],
    );
    assert.equal(aminaEvents.rows[0]?.count, 1);
    const aminaHold = await admin.query<{ status: string }>(
      `SELECT status::text AS status FROM app.funding_holds WHERE remittance_id = $1`,
      [aminaDraft.id],
    );
    assert.equal(aminaHold.rows[0]?.status, "CAPTURED");

    const timed = await draft(amina, 7000, "draft-timeout");
    await commit(amina, timed.id, "commit-timeout");
    const timedSubmit = await submit(amina, timed.id, "submit-timeout");
    const timedDispatch = await dispatch(unknown, amina, timed.id);
    assert.equal(timedDispatch.providerResolution, "UNKNOWN");
    const timedHold = await admin.query<{ status: string; resolution: string }>(
      `SELECT h.status::text AS status, r.provider_resolution AS resolution
       FROM app.funding_holds h
       JOIN app.remittances r ON r.id = h.remittance_id
       WHERE h.remittance_id = $1`,
      [timed.id],
    );
    assert.equal(timedHold.rows[0]?.status, "OPEN");
    assert.equal(timedHold.rows[0]?.resolution, "UNKNOWN");
    const queue = await accepted.inject({
      method: "GET",
      url: "/reconciliation/transfers",
      headers: auth(amina),
    });
    expectStatus(queue, 200);
    assert.equal(queue.body.includes(timed.transferReference), true);
    assert.equal((await dispatch(unknown, amina, timed.id)).claimed, false);
    const unsigned = await callback(accepted, {
      eventId: "evt-timeout-bad",
      idempotencyKey: timedSubmit.idempotencyKey,
      outcome: "succeeded",
      amountMinor: 7000,
    }, "not-a-signature");
    expectStatus(unsigned, 401);
    const wrongAmount = await callback(accepted, {
      eventId: "evt-timeout-amount",
      idempotencyKey: timedSubmit.idempotencyKey,
      outcome: "succeeded",
      amountMinor: 1,
    });
    expectStatus(wrongAmount, 200);
    assert.equal((wrongAmount.json() as { applied: boolean }).applied, false);
    const untouched = await admin.query<{ events: number; journals: number }>(
      `SELECT
         (SELECT count(*)::int FROM app.provider_events WHERE remittance_id = $1) AS events,
         (SELECT count(*)::int FROM app.journal_entries WHERE remittance_id = $1) AS journals`,
      [timed.id],
    );
    assert.equal(untouched.rows[0]?.events, 0);
    assert.equal(untouched.rows[0]?.journals, 0);
    const timedPaid = await callback(accepted, {
      eventId: "evt-timeout-ok",
      idempotencyKey: timedSubmit.idempotencyKey,
      outcome: "succeeded",
      amountMinor: 7000,
    });
    expectStatus(timedPaid, 200);
    const timedJournals = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.journal_entries WHERE remittance_id = $1`,
      [timed.id],
    );
    assert.equal(timedJournals.rows[0]?.count, 1);

    const failed = await draft(amina, 6000, "draft-failed");
    await commit(amina, failed.id, "commit-failed");
    const failedSubmit = await submit(amina, failed.id, "submit-failed");
    const failure = await callback(rejected, {
      eventId: "evt-failed",
      idempotencyKey: failedSubmit.idempotencyKey,
      outcome: "failed",
      amountMinor: 6000,
    });
    expectStatus(failure, 200);
    await callback(rejected, {
      eventId: "evt-failed",
      idempotencyKey: failedSubmit.idempotencyKey,
      outcome: "failed",
      amountMinor: 6000,
    });
    const failedRows = await admin.query<{ hold: string; remit: string; journals: number }>(
      `SELECT h.status::text AS hold, r.status::text AS remit,
              (SELECT count(*)::int FROM app.journal_entries WHERE remittance_id = r.id) AS journals
       FROM app.remittances r
       JOIN app.funding_holds h ON h.remittance_id = r.id
       WHERE r.id = $1`,
      [failed.id],
    );
    assert.equal(failedRows.rows[0]?.hold, "RELEASED");
    assert.equal(failedRows.rows[0]?.remit, "FAILED");
    assert.equal(failedRows.rows[0]?.journals, 0);

    const rejectedDispatch = await draft(amina, 5500, "draft-rejected");
    await commit(amina, rejectedDispatch.id, "commit-rejected");
    await submit(amina, rejectedDispatch.id, "submit-rejected");
    const rejectedResult = await dispatch(rejected, amina, rejectedDispatch.id);
    assert.equal(rejectedResult.providerResolution, "FAILED");
    const rejectedHold = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.funding_holds
       WHERE remittance_id = $1 AND status = 'RELEASED'`,
      [rejectedDispatch.id],
    );
    assert.equal(rejectedHold.rows[0]?.count, 1);

    const cancel = await draft(amina, 5000, "draft-cancel");
    await commit(amina, cancel.id, "commit-cancel");
    const cancelled = await accepted.inject({
      method: "POST",
      url: `/transfers/${cancel.id}/cancellation`,
      headers: { ...auth(amina), "idempotency-key": "cancel-5000" },
    });
    expectStatus(cancelled, 200);
    const cancelledRow = await admin.query<{ remit: string; hold: string }>(
      `SELECT r.status::text AS remit, h.status::text AS hold
       FROM app.remittances r
       JOIN app.funding_holds h ON h.remittance_id = r.id
       WHERE r.id = $1`,
      [cancel.id],
    );
    assert.equal(cancelledRow.rows[0]?.remit, "CANCELLED");
    assert.equal(cancelledRow.rows[0]?.hold, "RELEASED");

    const operatorReverse = await accepted.inject({
      method: "POST",
      url: `/remittances/${aminaDraft.id}/reversal`,
      headers: { ...auth(amina), "idempotency-key": "reverse-operator" },
    });
    expectStatus(operatorReverse, 403);
    const reversed = await accepted.inject({
      method: "POST",
      url: `/remittances/${aminaDraft.id}/reversal`,
      headers: { ...auth(fiona), "idempotency-key": "reverse-platform" },
    });
    expectStatus(reversed, 200);
    const reversals = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.journal_entries
       WHERE remittance_id = $1 AND kind = 'REVERSAL'`,
      [aminaDraft.id],
    );
    assert.equal(reversals.rows[0]?.count, 1);

    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL ROLE app_runtime");
      await admin.query(
        `UPDATE app.remittances SET sender_given_name = 'Rewritten' WHERE id = $1`,
        [aminaDraft.id],
      );
      assert.fail("runtime rewrote a receipt name");
    } catch (error) {
      assert.equal((error as { code?: string }).code, "42501");
    } finally {
      await admin.query("ROLLBACK");
    }
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await admin.end();
    await database.disconnect();
    await Promise.all(apps.map((app) => app.close()));
  }
});
