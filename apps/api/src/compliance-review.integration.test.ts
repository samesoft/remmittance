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
const secret = "compliance-review-secret";
const callbackSecret = "compliance-review-callback";

const tenant = "d9211111-1111-4111-8111-111111111010";
const branch = "d9211111-1111-4111-8111-111111111011";
const operatorAUser = "d9211111-1111-4111-8111-111111111101";
const operatorAAuth = "d9211111-1111-4111-8111-111111111102";
const operatorAMembership = "d9211111-1111-4111-8111-111111111103";
const operatorBUser = "d9211111-1111-4111-8111-111111111111";
const operatorBAuth = "d9211111-1111-4111-8111-111111111112";
const operatorBMembership = "d9211111-1111-4111-8111-111111111113";
const reviewerUser = "d9211111-1111-4111-8111-111111111121";
const reviewerAuth = "d9211111-1111-4111-8111-111111111122";
const adminUser = "d9211111-1111-4111-8111-111111111131";
const adminAuth = "d9211111-1111-4111-8111-111111111132";
const adminMembership = "d9211111-1111-4111-8111-111111111133";
const platformUser = "d9211111-1111-4111-8111-111111111141";
const platformAuth = "d9211111-1111-4111-8111-111111111142";
const financeUser = "d9211111-1111-4111-8111-111111111151";
const financeAuth = "d9211111-1111-4111-8111-111111111152";

type CaseView = {
  id: string;
  remittanceId: string;
  transferReference: string;
  senderName: string;
  amountMinor: number | string;
  currencyCode: string;
  submittedAt: string;
  regionCode: string | null;
  purposeCode: string;
  triggers: string[];
  thresholdSource: string;
  priorCountedMinor: number | string;
  projectedTotalMinor: number | string;
  monthlyThresholdMinor: number | string | null;
  regionalMonthlyMinor: number | string | null;
  individualMonthlyMinor: number | string | null;
  transferRevision: number;
  caseStatus: string;
  remittanceStatus: string;
  notice: string | null;
  decisionChanged: boolean;
  history: Array<{ action: string; reason: string }>;
};

type DecisionView = {
  applied: boolean;
  enqueued: boolean;
  notice: string | null;
  decisionChanged: boolean;
  case: CaseView;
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

function minor(value: number | string | null): number | null {
  if (value === null) {
    return null;
  }
  return typeof value === "number" ? value : Number(value);
}

test("compliance review releases one payout without changing the sender threshold", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    customers: database.customers,
    finance: database.finance,
    transfers: database.transfers,
    compliance: database.compliance,
    callbackSecret,
    fakeVerifierEnabled: true,
    payoutProvider: createScriptedPayoutProvider("accepted"),
  });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(`UPDATE app.currencies SET is_enabled = false WHERE code <> 'USD'`);
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status, sending_currency_code, compliance_timezone)
       VALUES ($1, 'review-demo', 'Review Demo', 'Review Demo LLC', 'ACTIVE', 'USD', 'Africa/Nairobi')`,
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
         ($1, $2, 'Agent A'), ($3, $4, 'Agent B'), ($5, $6, 'Reviewer'),
         ($7, $8, 'Main Admin'), ($9, $10, 'Platform Admin'), ($11, $12, 'Finance')`,
      [
        operatorAUser, operatorAAuth, operatorBUser, operatorBAuth, reviewerUser, reviewerAuth,
        adminUser, adminAuth, platformUser, platformAuth, financeUser, financeAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $4, $5, $6, 'OPERATOR'),
         ($2, $4, $5, $7, 'OPERATOR'),
         ($3, $4, $5, $8, 'MAIN_ADMIN')`,
      [operatorAMembership, operatorBMembership, adminMembership, tenant, branch, operatorAUser, operatorBUser, adminUser],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_FINANCE')`,
      [platformUser, financeUser],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (main_agent_id, status, approved_legal_name, approved_at)
       VALUES ($1, 'APPROVED', 'Review Demo LLC', clock_timestamp())`,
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
      [tenant, branch, operatorAUser, operatorBUser],
    );
    await admin.query(
      `INSERT INTO app.compliance_review_grants (main_agent_id, app_user_id) VALUES ($1, $2)`,
      [tenant, reviewerUser],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, scope_region, version_number, status,
         single_mode, monthly_mode, monthly_amount_minor,
         currency_code, timezone, effective_on, created_by, published_by, published_at
       ) VALUES
         ($1, 'US', NULL, 1, 'PUBLISHED', 'NO_THRESHOLD', 'NO_THRESHOLD', NULL, 'USD', 'Africa/Nairobi', DATE '2026-01-01', $2, $3, clock_timestamp()),
         ($1, 'US', 'Region A', 1, 'PUBLISHED', 'NO_THRESHOLD', 'SET_AMOUNT', 5000, 'USD', 'Africa/Nairobi', DATE '2026-01-01', $2, $3, clock_timestamp())`,
      [tenant, platformUser, financeUser],
    );

    const tokenA = await sign(operatorAAuth);
    const tokenB = await sign(operatorBAuth);
    const tokenReviewer = await sign(reviewerAuth);
    const tokenAdmin = await sign(adminAuth);
    const tokenPlatform = await sign(platformAuth);
    const tokenFinance = await sign(financeAuth);
    const authA = { authorization: `Bearer ${tokenA}`, "x-membership-id": operatorAMembership };
    const authB = { authorization: `Bearer ${tokenB}`, "x-membership-id": operatorBMembership };
    const authReviewer = { authorization: `Bearer ${tokenReviewer}` };

    assert.equal((await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${tokenFinance}`, "idempotency-key": "review-top-up" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    })).statusCode, 200);

    async function person(headers: Record<string, string>, e164: string, givenName: string, familyName: string) {
      const session = await app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers,
        payload: { purpose: "SEND", e164, givenName, familyName },
      });
      assert.equal(session.statusCode, 201, session.body);
      const decision = await app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers,
        payload: { decision: "create" },
      });
      assert.equal(decision.statusCode, 200, decision.body);
      const customer = decision.json() as { customerId: string; customerReference: string };
      await admin.query(
        `UPDATE app.customers SET residence_country = 'US', residence_region = 'Region A' WHERE id = $1`,
        [customer.customerId],
      );
      return customer;
    }

    async function serveExisting(headers: Record<string, string>, e164: string, givenName: string, familyName: string, customerReference: string) {
      const session = await app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers,
        payload: { purpose: "SEND", e164, givenName, familyName },
      });
      assert.equal(session.statusCode, 201, session.body);
      const decision = await app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers,
        payload: { decision: "reuse", customerReference },
      });
      assert.equal(decision.statusCode, 200, decision.body);
    }

    async function prepare(senderId: string, amount: number, key: string, headers: Record<string, string>, purpose: string) {
      const draft = await app.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...headers, "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: senderId, receiverCustomerId: receiver.customerId, sourceAmountMinor: amount, feeMinor: 0 },
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const id = (draft.json() as { id: string }).id;
      await admin.query(
        `UPDATE app.remittances
         SET purpose_code = $2, purpose_label = $3
         WHERE id = $1`,
        [id, purpose, purpose === "EDUCATION" ? "Education" : "Family support"],
      );
      assert.equal((await app.inject({ method: "POST", url: `/transfers/${id}/review`, headers })).statusCode, 200);
      assert.equal((await app.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...headers, "idempotency-key": `${key}-commit` },
      })).statusCode, 200);
      return id;
    }

    async function submit(id: string, key: string, headers: Record<string, string>) {
      return app.inject({
        method: "POST",
        url: `/transfers/${id}/submission`,
        headers: { ...headers, "idempotency-key": key },
      });
    }

    async function outboxCount(remittanceId: string): Promise<number> {
      const result = await admin.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM app.outbox_events WHERE remittance_id = $1 AND event_type = 'payout.submit'`,
        [remittanceId],
      );
      return result.rows[0]?.count ?? 0;
    }

    const maria = await person(authA, "+15552000001", "Maria", "Santos");
    const nora = await person(authA, "+15552000002", "Nora", "Adeyemi");
    const omar = await person(authA, "+15552000003", "Omar", "Hassan");
    const leah = await person(authA, "+15552000004", "Leah", "Okeke");
    const sam = await person(authA, "+15552000005", "Sam", "Ibrahim");
    const ivy = await person(authA, "+15552000006", "Ivy", "Chen");
    const eve = await person(authA, "+15552000007", "Eve", "Month");
    const receiver = await person(authA, "+15552000008", "Rita", "Diaz");
    await serveExisting(authB, "+15552000001", "Maria", "Santos", maria.customerReference);
    await serveExisting(authB, "+15552000002", "Nora", "Adeyemi", nora.customerReference);
    await serveExisting(authB, "+15552000008", "Rita", "Diaz", receiver.customerReference);

    const completed = await prepare(maria.customerId, 4200, "maria-4200", authA, "FAMILY_SUPPORT");
    const completedSubmit = await submit(completed, "maria-4200-submit", authA);
    assert.equal(completedSubmit.statusCode, 200, completedSubmit.body);
    assert.equal(completedSubmit.json().status, "PAYOUT_PENDING");
    const dispatched = await app.inject({
      method: "POST",
      url: `/transfers/${completed}/dispatch`,
      headers: authA,
    });
    assert.equal(dispatched.statusCode, 200, dispatched.body);
    const callback = {
      eventId: "maria-paid",
      idempotencyKey: completedSubmit.json().idempotencyKey as string,
      outcome: "succeeded",
      amountMinor: 4200,
    };
    assert.equal((await app.inject({
      method: "POST",
      url: "/provider-callbacks/fake-payout",
      headers: {
        "content-type": "application/json",
        "x-provider-signature": signCallback(callbackSecret, callback),
      },
      payload: callback,
    })).statusCode, 200);
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.remittances WHERE id = $1`, [completed])).rows[0]?.status, "PAID");

    const pending = await prepare(maria.customerId, 1000, "maria-1000", authB, "EDUCATION");
    const pendingSubmit = await submit(pending, "maria-1000-submit", authB);
    assert.equal(pendingSubmit.statusCode, 200, pendingSubmit.body);
    assert.equal(pendingSubmit.json().status, "PENDING_COMPLIANCE");
    assert.equal(pendingSubmit.json().notice, "Pending compliance review");
    assert.equal(pendingSubmit.json().idempotencyKey, undefined);
    const receipt = await app.inject({ method: "GET", url: `/transfers/${pending}`, headers: authB });
    assert.equal(receipt.statusCode, 200, receipt.body);
    assert.match(receipt.body, /Pending compliance review/);
    assert.equal(receipt.body.includes("4200"), false);
    assert.equal(receipt.body.includes("5200"), false);
    assert.equal(receipt.body.includes("MONTHLY"), false);
    assert.equal(receipt.body.includes("5000"), false);
    assert.equal((await app.inject({ method: "GET", url: "/compliance/cases", headers: authB })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: "/compliance/cases", headers: authA })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: "/compliance/cases",
      headers: { authorization: `Bearer ${tokenAdmin}`, "x-membership-id": adminMembership },
    })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: "/compliance/cases",
      headers: { authorization: `Bearer ${tokenPlatform}` },
    })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: `/transfers/${pending}/payout`, headers: authA })).statusCode, 404);
    assert.equal(await outboxCount(pending), 0);

    const queue = await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer });
    assert.equal(queue.statusCode, 200, queue.body);
    const cases = queue.json() as CaseView[];
    const mariaCase = cases.find((item) => item.remittanceId === pending);
    assert.ok(mariaCase);
    assert.equal(mariaCase.senderName, "Maria Santos");
    assert.equal(minor(mariaCase.amountMinor), 1000);
    assert.equal(mariaCase.currencyCode, "USD");
    assert.equal(mariaCase.regionCode, "Region A");
    assert.equal(mariaCase.purposeCode, "EDUCATION");
    assert.deepEqual(mariaCase.triggers, ["MONTHLY_THRESHOLD_EXCEEDED"]);
    assert.equal(mariaCase.thresholdSource, "REGIONAL");
    assert.equal(minor(mariaCase.priorCountedMinor), 4200);
    assert.equal(minor(mariaCase.projectedTotalMinor), 5200);
    assert.equal(minor(mariaCase.regionalMonthlyMinor), 5000);
    assert.equal(minor(mariaCase.individualMonthlyMinor), null);
    assert.equal(mariaCase.history.length, 0);
    assert.equal(JSON.stringify(mariaCase).includes("documentNumber"), false);
    assert.equal(typeof mariaCase.submittedAt, "string");
    assert.equal(mariaCase.transferReference.length > 0, true);

    const wrongRevision = await app.inject({
      method: "POST",
      url: `/compliance/cases/${mariaCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: "Wrong revision", transferRevision: mariaCase.transferRevision + 1 },
    });
    assert.equal(wrongRevision.statusCode, 409, wrongRevision.body);
    const missingReason = await app.inject({
      method: "POST",
      url: `/compliance/cases/${mariaCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: " ", transferRevision: mariaCase.transferRevision },
    });
    assert.equal(missingReason.statusCode, 400, missingReason.body);

    await admin.query(
      `INSERT INTO app.compliance_review_grants (main_agent_id, app_user_id) VALUES ($1, $2)`,
      [tenant, operatorBUser],
    );
    const selfApproval = await app.inject({
      method: "POST",
      url: `/compliance/cases/${mariaCase.id}/decision`,
      headers: authB,
      payload: { action: "APPROVE", reason: "I submitted this", transferRevision: mariaCase.transferRevision },
    });
    assert.equal(selfApproval.statusCode, 403, selfApproval.body);

    const [firstApproval, secondApproval] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/compliance/cases/${mariaCase.id}/decision`,
        headers: authReviewer,
        payload: { action: "APPROVE", reason: "Exception for this transfer", transferRevision: mariaCase.transferRevision },
      }),
      app.inject({
        method: "POST",
        url: `/compliance/cases/${mariaCase.id}/decision`,
        headers: authReviewer,
        payload: { action: "APPROVE", reason: "Exception for this transfer", transferRevision: mariaCase.transferRevision },
      }),
    ]);
    assert.equal(firstApproval.statusCode, 200, firstApproval.body);
    assert.equal(secondApproval.statusCode, 200, secondApproval.body);
    assert.equal(await outboxCount(pending), 1);
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.remittances WHERE id = $1`, [pending])).rows[0]?.status, "PAYOUT_PENDING");
    assert.equal((await admin.query(
      `SELECT monthly_amount_minor FROM app.sending_rule_versions
       WHERE main_agent_id = $1 AND scope_region = 'Region A' AND version_number = 1`,
      [tenant],
    )).rows[0]?.monthly_amount_minor, "5000");
    assert.equal((await admin.query(
      `SELECT count(*)::int AS count FROM app.customer_sending_limits WHERE customer_id = $1`,
      [maria.customerId],
    )).rows[0]?.count, 0);
    const usage = await admin.query<{ principal_minor: string; status: string }>(
      `SELECT principal_minor::text, status FROM app.sender_usage_entries WHERE remittance_id = ANY($1::uuid[]) ORDER BY principal_minor`,
      [[completed, pending]],
    );
    assert.deepEqual(usage.rows.map((row) => [row.principal_minor, row.status]), [["1000", "RESERVED"], ["4200", "RESERVED"]]);
    assert.equal((await app.inject({ method: "GET", url: `/transfers/${pending}/payout`, headers: authA })).statusCode, 200);

    const infoTransfer = await prepare(leah.customerId, 5001, "leah-info", authA, "FAMILY_SUPPORT");
    assert.equal((await submit(infoTransfer, "leah-info-submit", authA)).json().status, "PENDING_COMPLIANCE");
    const infoCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === infoTransfer);
    assert.ok(infoCase);
    const infoDecision = await app.inject({
      method: "POST",
      url: `/compliance/cases/${infoCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "REQUEST_INFORMATION", reason: "Need the school invoice", transferRevision: infoCase.transferRevision },
    });
    assert.equal(infoDecision.statusCode, 200, infoDecision.body);
    assert.equal((infoDecision.json() as DecisionView).enqueued, false);
    assert.equal((infoDecision.json() as DecisionView).case.caseStatus, "INFORMATION_REQUESTED");
    assert.equal((infoDecision.json() as DecisionView).case.history[0]?.reason, "Need the school invoice");
    assert.equal(await outboxCount(infoTransfer), 0);
    assert.equal((await app.inject({ method: "GET", url: `/transfers/${infoTransfer}/payout`, headers: authA })).statusCode, 404);

    const rejectedTransfer = await prepare(sam.customerId, 5001, "sam-reject", authA, "FAMILY_SUPPORT");
    assert.equal((await submit(rejectedTransfer, "sam-reject-submit", authA)).json().status, "PENDING_COMPLIANCE");
    const rejectedCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === rejectedTransfer);
    assert.ok(rejectedCase);
    const rejection = await app.inject({
      method: "POST",
      url: `/compliance/cases/${rejectedCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "REJECT", reason: "Purpose is not supported", transferRevision: rejectedCase.transferRevision },
    });
    assert.equal(rejection.statusCode, 200, rejection.body);
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.remittances WHERE id = $1`, [rejectedTransfer])).rows[0]?.status, "CANCELLED");
    assert.equal((await admin.query(`SELECT status FROM app.sender_usage_entries WHERE remittance_id = $1`, [rejectedTransfer])).rows[0]?.status, "RELEASED");
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.funding_holds WHERE remittance_id = $1`, [rejectedTransfer])).rows[0]?.status, "RELEASED");
    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${rejectedCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "REJECT", reason: "Again", transferRevision: rejectedCase.transferRevision },
    })).statusCode, 409);
    assert.equal(await outboxCount(rejectedTransfer), 0);
    assert.equal((await admin.query(
      `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1`,
      [rejectedTransfer],
    )).rows[0]?.count, 1);

    const changedPurpose = await prepare(omar.customerId, 5001, "omar-purpose", authA, "FAMILY_SUPPORT");
    assert.equal((await submit(changedPurpose, "omar-purpose-submit", authA)).json().status, "PENDING_COMPLIANCE");
    await admin.query(
      `UPDATE app.remittances SET purpose_code = 'MEDICAL', purpose_label = 'Medical' WHERE id = $1`,
      [changedPurpose],
    );
    const purposeCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === changedPurpose);
    assert.ok(purposeCase);
    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${purposeCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: "Terms changed", transferRevision: purposeCase.transferRevision },
    })).statusCode, 409);
    assert.equal(await outboxCount(changedPurpose), 0);

    const unfunded = await prepare(ivy.customerId, 5001, "ivy-funding", authA, "FAMILY_SUPPORT");
    assert.equal((await submit(unfunded, "ivy-funding-submit", authA)).json().status, "PENDING_COMPLIANCE");
    await admin.query(`UPDATE app.funding_holds SET status = 'RELEASED' WHERE remittance_id = $1`, [unfunded]);
    const unfundedCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === unfunded);
    assert.ok(unfundedCase);
    const awaiting = await app.inject({
      method: "POST",
      url: `/compliance/cases/${unfundedCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: "Approved before funds are available", transferRevision: unfundedCase.transferRevision },
    });
    assert.equal(awaiting.statusCode, 200, awaiting.body);
    assert.equal((awaiting.json() as DecisionView).notice, "Compliance approved — awaiting funding");
    assert.equal((awaiting.json() as DecisionView).enqueued, false);
    assert.equal(await outboxCount(unfunded), 0);
    assert.equal((await admin.query(`SELECT status::text AS status FROM app.remittances WHERE id = $1`, [unfunded])).rows[0]?.status, "PENDING_COMPLIANCE");

    await admin.query(
      `INSERT INTO app.customer_sending_limits (
         main_agent_id, customer_id, version_number, status, single_mode, monthly_mode, monthly_amount_minor,
         reason, effective_on, created_by, published_by, published_at
       ) VALUES (
         $1, $2, 1, 'PUBLISHED', 'NONE', 'SET_AMOUNT', 2000,
         'Stricter individual monthly limit', DATE '2026-01-01', $3, $4, clock_timestamp()
       )`,
      [tenant, nora.customerId, platformUser, financeUser],
    );
    const individualTransfer = await prepare(nora.customerId, 2100, "nora-2100", authB, "EDUCATION");
    const individualSubmit = await submit(individualTransfer, "nora-2100-submit", authB);
    assert.equal(individualSubmit.json().status, "PENDING_COMPLIANCE");
    const individualCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === individualTransfer);
    assert.ok(individualCase);
    assert.equal(individualCase.thresholdSource, "INDIVIDUAL");
    assert.equal(minor(individualCase.individualMonthlyMinor), 2000);
    assert.equal(minor(individualCase.regionalMonthlyMinor), 5000);
    assert.equal(minor(individualCase.projectedTotalMinor), 2100);
    assert.deepEqual(individualCase.triggers, ["MONTHLY_THRESHOLD_EXCEEDED"]);

    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, scope_region, version_number, status,
         single_mode, monthly_mode, monthly_amount_minor,
         currency_code, timezone, effective_on, created_by, published_by, published_at
       ) VALUES (
         $1, 'US', 'Region A', 2, 'PUBLISHED', 'NO_THRESHOLD', 'SET_AMOUNT', 8000,
         'USD', 'Africa/Nairobi', DATE '2026-06-01', $2, $3, clock_timestamp()
       )`,
      [tenant, platformUser, financeUser],
    );
    const changed = await app.inject({
      method: "POST",
      url: `/compliance/cases/${individualCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: "Recheck the published rule", transferRevision: individualCase.transferRevision },
    });
    assert.equal(changed.statusCode, 200, changed.body);
    const changedBody = changed.json() as DecisionView;
    assert.equal(changedBody.decisionChanged, true);
    assert.equal(changedBody.applied, false);
    assert.equal(minor(changedBody.case.projectedTotalMinor), 2100);
    assert.equal(await outboxCount(individualTransfer), 0);
    const confirmed = await app.inject({
      method: "POST",
      url: `/compliance/cases/${individualCase.id}/decision`,
      headers: authReviewer,
      payload: {
        action: "APPROVE",
        reason: "Approve this transfer under the current evaluation",
        transferRevision: individualCase.transferRevision,
        confirmChange: true,
      },
    });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    assert.equal((confirmed.json() as DecisionView).enqueued, true);
    assert.equal(await outboxCount(individualTransfer), 1);
    assert.equal((await admin.query(
      `SELECT monthly_amount_minor::text AS amount FROM app.customer_sending_limits WHERE customer_id = $1`,
      [nora.customerId],
    )).rows[0]?.amount, "2000");
    assert.equal((await admin.query(
      `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1 AND status = 'RESERVED'`,
      [individualTransfer],
    )).rows[0]?.count, 1);

    const rollover = await prepare(eve.customerId, 8001, "eve-month", authA, "FAMILY_SUPPORT");
    assert.equal((await submit(rollover, "eve-month-submit", authA)).json().status, "PENDING_COMPLIANCE");
    await admin.query(`ALTER TABLE app.sender_limit_evaluations DISABLE TRIGGER sender_limit_evaluations_guard`);
    try {
      await admin.query(
        `UPDATE app.sender_limit_evaluations
         SET month_start = (month_start - INTERVAL '1 month')::date
         WHERE remittance_id = $1`,
        [rollover],
      );
    } finally {
      await admin.query(`ALTER TABLE app.sender_limit_evaluations ENABLE TRIGGER sender_limit_evaluations_guard`);
    }
    const rolloverCase = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authReviewer })).json() as CaseView[])
      .find((item) => item.remittanceId === rollover);
    assert.ok(rolloverCase);
    const rolloverChanged = await app.inject({
      method: "POST",
      url: `/compliance/cases/${rolloverCase.id}/decision`,
      headers: authReviewer,
      payload: { action: "APPROVE", reason: "Month moved", transferRevision: rolloverCase.transferRevision },
    });
    assert.equal(rolloverChanged.statusCode, 200, rolloverChanged.body);
    assert.equal((rolloverChanged.json() as DecisionView).decisionChanged, true);
    assert.equal(minor((rolloverChanged.json() as DecisionView).case.projectedTotalMinor), 8001);
    const rolloverConfirmed = await app.inject({
      method: "POST",
      url: `/compliance/cases/${rolloverCase.id}/decision`,
      headers: authReviewer,
      payload: {
        action: "APPROVE",
        reason: "Approve in the current month",
        transferRevision: rolloverCase.transferRevision,
        confirmChange: true,
      },
    });
    assert.equal(rolloverConfirmed.statusCode, 200, rolloverConfirmed.body);
    assert.equal(await outboxCount(rollover), 1);
    assert.equal((await admin.query(
      `SELECT count(*)::int AS count FROM app.sender_usage_entries WHERE remittance_id = $1`,
      [rollover],
    )).rows[0]?.count, 1);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
