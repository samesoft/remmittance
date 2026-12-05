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
const secret = "compliance-case-report-secret";

const tenant = "e9311111-1111-4111-8111-111111111010";
const sendingBranch = "e9311111-1111-4111-8111-111111111011";
const reviewBranch = "e9311111-1111-4111-8111-111111111012";
const senderUser = "e9311111-1111-4111-8111-111111111101";
const senderAuth = "e9311111-1111-4111-8111-111111111102";
const senderMembership = "e9311111-1111-4111-8111-111111111103";
const officerAUser = "e9311111-1111-4111-8111-111111111111";
const officerAAuth = "e9311111-1111-4111-8111-111111111112";
const officerAMembership = "e9311111-1111-4111-8111-111111111113";
const officerBUser = "e9311111-1111-4111-8111-111111111121";
const officerBAuth = "e9311111-1111-4111-8111-111111111122";
const officerBMembership = "e9311111-1111-4111-8111-111111111123";
const publisherUser = "e9311111-1111-4111-8111-111111111131";
const publisherAuth = "e9311111-1111-4111-8111-111111111132";

type ReportRow = {
  caseId: string;
  remittanceId: string;
  transferReference: string;
  fromLabel: string | null;
  toLabel: string | null;
  senderName: string | null;
  sendingBranchName: string | null;
  corridorCode: string | null;
  originCountry: string | null;
  amountMinor: number | string | null;
  currencyCode: string | null;
  triggerLabel: string | null;
  triggers: string[];
  status: string;
  submittedByName: string | null;
  officerName: string | null;
  resolvedByName: string | null;
  decisionReason: string | null;
  submittedAt: string | null;
  queuedAt: string | null;
  firstReviewAt: string | null;
  resolvedAt: string | null;
  sendingTimezone: string | null;
  complianceTimezone: string | null;
  queueWaitMinutes: number | string | null;
  awaitingInformationMinutes: number | string | null;
  elapsedMinutes: number | string | null;
  elapsedKind: string;
};

type ReportPage = { rows: ReportRow[]; total: number; receivedDateLabel: string };
type ReportDetail = ReportRow & {
  receiverName: string | null;
  workedBy: string[];
  timeline: Array<{ action: string; actorName: string | null }>;
};

function numberOrNull(value: number | string | null): number | null {
  if (value === null) {
    return null;
  }
  return typeof value === "number" ? value : Number(value);
}

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("a compliance case report keeps one row through handoff and different timezones", { skip }, async () => {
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
    callbackSecret: "compliance-case-report-callback",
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
       VALUES ($1, 'case-report', 'Case Report Exchange', 'Case Report Exchange LLC', 'ACTIVE', 'USD', 'Africa/Nairobi')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status, timezone, country_code)
       VALUES
         ($1, $3, 'market', 'Market Desk', 'ACTIVE', 'America/Chicago', 'US'),
         ($2, $3, 'review', 'Review Office', 'ACTIVE', 'Africa/Nairobi', 'KE')`,
      [sendingBranch, reviewBranch, tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
       VALUES ($1, $2, 'USD', 5000000)`,
      [tenant, sendingBranch],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Sending Operator'),
         ($3, $4, 'Officer Amina'),
         ($5, $6, 'Officer Basim'),
         ($7, $8, 'Publisher')`,
      [senderUser, senderAuth, officerAUser, officerAAuth, officerBUser, officerBAuth, publisherUser, publisherAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $4, $5, $6, 'OPERATOR'),
         ($2, $4, $7, $8, 'OPERATOR'),
         ($3, $4, $7, $9, 'OPERATOR')`,
      [
        senderMembership, officerAMembership, officerBMembership,
        tenant, sendingBranch, senderUser, reviewBranch, officerAUser, officerBUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
      [publisherUser],
    );
    await admin.query(
      `INSERT INTO app.compliance_review_grants (main_agent_id, app_user_id) VALUES ($1, $2), ($1, $3)`,
      [tenant, officerAUser, officerBUser],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (main_agent_id, status, approved_legal_name, approved_at)
       VALUES ($1, 'APPROVED', 'Case Report Exchange LLC', clock_timestamp())`,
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
      [tenant, sendingBranch, senderUser, officerAUser],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, scope_region, version_number, status,
         single_mode, single_amount_minor, monthly_mode, monthly_amount_minor,
         currency_code, timezone, effective_on, created_by, published_by, published_at
       ) VALUES (
         $1, 'US', NULL, 1, 'PUBLISHED',
         'SET_AMOUNT', 1000, 'SET_AMOUNT', 1500,
         'USD', 'Africa/Nairobi', DATE '2026-01-01', $2, $3, clock_timestamp()
       )`,
      [tenant, publisherUser, officerAUser],
    );

    const tokenSender = await sign(senderAuth);
    const tokenA = await sign(officerAAuth);
    const tokenB = await sign(officerBAuth);
    const authSender = { authorization: `Bearer ${tokenSender}`, "x-membership-id": senderMembership };
    const authA = { authorization: `Bearer ${tokenA}`, "x-membership-id": officerAMembership };
    const authB = { authorization: `Bearer ${tokenB}`, "x-membership-id": officerBMembership };

    const financeToken = await sign(publisherAuth);
    assert.equal((await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { authorization: `Bearer ${financeToken}`, "idempotency-key": "case-report-top-up" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    })).statusCode, 200);

    async function person(e164: string, givenName: string, familyName: string, country: string) {
      const session = await app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers: authSender,
        payload: { purpose: "SEND", e164, givenName, familyName },
      });
      assert.equal(session.statusCode, 201, session.body);
      const decision = await app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers: authSender,
        payload: { decision: "create" },
      });
      assert.equal(decision.statusCode, 200, decision.body);
      const customer = decision.json() as { customerId: string };
      await admin.query(`UPDATE app.customers SET residence_country = $2, residence_region = NULL WHERE id = $1`, [
        customer.customerId,
        country,
      ]);
      return customer.customerId;
    }

    const senderId = await person("+15553000001", "Ada", "Sender", "US");
    const receiverId = await person("+254700000001", "Bo", "Receiver", "KE");

    const preview = await app.inject({
      method: "POST",
      url: "/transfers/sender-limit-preview",
      headers: authSender,
      payload: { senderCustomerId: senderId, sourceAmountMinor: 2000 },
    });
    assert.equal(preview.statusCode, 200, preview.body);
    assert.equal(await caseCount(admin), 0);

    async function prepare(amount: number, key: string) {
      const draft = await app.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...authSender, "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: senderId, receiverCustomerId: receiverId, sourceAmountMinor: amount, feeMinor: 0 },
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const id = (draft.json() as { id: string }).id;
      await admin.query(
        `UPDATE app.remittances SET purpose_code = 'FAMILY_SUPPORT', purpose_label = 'Family support' WHERE id = $1`,
        [id],
      );
      assert.equal((await app.inject({ method: "POST", url: `/transfers/${id}/review`, headers: authSender })).statusCode, 200);
      assert.equal((await app.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...authSender, "idempotency-key": `${key}-commit` },
      })).statusCode, 200);
      return id;
    }

    const transferId = await prepare(2000, "handoff");
    const unconfirmed = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/submission`,
      headers: { ...authSender, "idempotency-key": "handoff-preview" },
      payload: { confirmReview: false },
    });
    assert.equal(unconfirmed.statusCode, 200, unconfirmed.body);
    assert.equal(unconfirmed.json().confirmationRequired, true);
    assert.equal(await caseCount(admin), 0);

    const submitted = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/submission`,
      headers: { ...authSender, "idempotency-key": "handoff-submit" },
      payload: { confirmReview: true },
    });
    assert.equal(submitted.statusCode, 200, submitted.body);
    assert.equal(submitted.json().status, "PENDING_COMPLIANCE");
    assert.equal(await caseCount(admin), 1);
    assert.equal(await queuedCount(admin, transferId), 1);

    const replay = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/submission`,
      headers: { ...authSender, "idempotency-key": "handoff-submit" },
      payload: { confirmReview: true },
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(await caseCount(admin), 1);
    assert.equal(await queuedCount(admin, transferId), 1);
    const duplicate = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/submission`,
      headers: { ...authSender, "idempotency-key": "handoff-submit-again" },
      payload: { confirmReview: true },
    });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
    assert.equal(await caseCount(admin), 1);

    const openPage = await app.inject({ method: "GET", url: "/compliance/case-report?status=OPEN", headers: authA });
    assert.equal(openPage.statusCode, 200, openPage.body);
    const openBody = openPage.json() as ReportPage;
    assert.equal(openBody.total, 1);
    assert.match(openBody.receivedDateLabel, /queued/i);
    const openRow = openBody.rows[0];
    assert.ok(openRow);
    assert.equal(openRow.remittanceId, transferId);
    assert.equal(openRow.elapsedKind, "open");
    assert.equal(openRow.firstReviewAt, null);
    assert.equal(numberOrNull(openRow.queueWaitMinutes), null);
    assert.equal(openRow.resolvedAt, null);
    assert.equal(openRow.resolvedByName, null);
    assert.equal(typeof numberOrNull(openRow.elapsedMinutes), "number");
    assert.equal(openRow.triggers.length, 2);
    assert.match(openRow.triggerLabel ?? "", /SINGLE/);
    assert.match(openRow.triggerLabel ?? "", /MONTHLY/);

    const caseId = openRow.caseId;
    const revision = (await app.inject({ method: "GET", url: "/compliance/cases", headers: authA })).json() as Array<{ id: string; transferRevision: number }>;
    const transferRevision = revision.find((item) => item.id === caseId)?.transferRevision;
    assert.equal(typeof transferRevision, "number");

    const assigned = await app.inject({
      method: "POST",
      url: `/compliance/cases/${caseId}/assignment`,
      headers: authA,
      payload: { membershipId: officerAMembership },
    });
    assert.equal(assigned.statusCode, 200, assigned.body);
    const assignedDetail = await detail(app, authA, caseId);
    assert.equal(assignedDetail.firstReviewAt, null);
    assert.equal(numberOrNull(assignedDetail.queueWaitMinutes), null);
    assert.ok(assignedDetail.timeline.some((entry) => entry.action === "ASSIGNED" && entry.actorName === "Officer Amina"));

    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${caseId}/review`,
      headers: authA,
    })).statusCode, 200);
    const started = await detail(app, authA, caseId);
    assert.equal(typeof started.firstReviewAt, "string");
    const firstReviewAt = started.firstReviewAt;

    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${caseId}/assignment`,
      headers: authA,
      payload: { membershipId: officerBMembership },
    })).statusCode, 200);
    const handed = await detail(app, authA, caseId);
    assert.equal(handed.firstReviewAt, firstReviewAt);
    assert.ok(handed.timeline.some((entry) => entry.action === "REASSIGNED" && entry.actorName === "Officer Amina"));
    assert.ok(handed.timeline.some((entry) => entry.action === "REVIEW_STARTED" && entry.actorName === "Officer Amina"));

    const approved = await app.inject({
      method: "POST",
      url: `/compliance/cases/${caseId}/decision`,
      headers: authB,
      payload: { action: "APPROVE", reason: "Cleared after handoff", transferRevision, confirmChange: true },
    });
    assert.equal(approved.statusCode, 200, approved.body);

    const resolvedPage = await app.inject({
      method: "GET",
      url: `/compliance/case-report?reference=${encodeURIComponent(openRow.transferReference)}`,
      headers: authA,
    });
    assert.equal(resolvedPage.statusCode, 200, resolvedPage.body);
    const resolvedRows = (resolvedPage.json() as ReportPage).rows;
    assert.equal(resolvedRows.length, 1);
    const resolved = resolvedRows[0];
    assert.ok(resolved);
    assert.equal(resolved.caseId, caseId);
    assert.equal(resolved.submittedByName, "Sending Operator");
    assert.equal(resolved.officerName, "Officer Basim");
    assert.equal(resolved.resolvedByName, "Officer Basim");
    assert.equal(resolved.decisionReason, "Cleared after handoff");
    assert.equal(resolved.sendingTimezone, "America/Chicago");
    assert.equal(resolved.complianceTimezone, "Africa/Nairobi");
    assert.equal(resolved.corridorCode, "US-KE");
    assert.equal(resolved.sendingBranchName, "Market Desk");
    assert.equal(resolved.elapsedKind, "resolved");
    const elapsed = numberOrNull(resolved.elapsedMinutes);
    const expected = (Date.parse(resolved.resolvedAt ?? "") - Date.parse(resolved.queuedAt ?? "")) / 60000;
    assert.equal(elapsed === null, false);
    assert.ok(Math.abs((elapsed ?? 0) - expected) < 0.001);
    const queueWait = numberOrNull(resolved.queueWaitMinutes);
    const expectedWait = (Date.parse(resolved.firstReviewAt ?? "") - Date.parse(resolved.queuedAt ?? "")) / 60000;
    assert.equal(queueWait === null, false);
    assert.ok(Math.abs((queueWait ?? 0) - expectedWait) < 0.001);

    const resolvedDetail = await detail(app, authB, caseId);
    assert.ok(resolvedDetail.timeline.some((entry) => entry.actorName === "Officer Amina"));
    assert.ok(resolvedDetail.timeline.some((entry) => entry.action === "APPROVE" && entry.actorName === "Officer Basim"));
    assert.ok(resolvedDetail.workedBy.includes("Officer Amina"));
    assert.ok(resolvedDetail.workedBy.includes("Officer Basim"));
    assert.equal(resolvedDetail.workedBy.includes("Sending Operator"), false);
    assert.equal(resolvedDetail.senderName, "Ada Sender");
    assert.equal(resolvedDetail.receiverName, "Bo Receiver");

    const ownTransfer = await app.inject({ method: "GET", url: `/transfers/${transferId}`, headers: authSender });
    assert.equal(ownTransfer.statusCode, 200, ownTransfer.body);
    assert.equal(ownTransfer.body.includes("Cleared after handoff"), false);
    assert.equal(ownTransfer.body.includes("Officer Basim"), false);

    const openTransfer = await prepare(2500, "still-open");
    const openSubmit = await app.inject({
      method: "POST",
      url: `/transfers/${openTransfer}/submission`,
      headers: { ...authSender, "idempotency-key": "still-open-submit" },
      payload: { confirmReview: true },
    });
    assert.equal(openSubmit.statusCode, 200, openSubmit.body);
    const openCases = await app.inject({ method: "GET", url: "/compliance/case-report?status=OPEN", headers: authA });
    const stillOpen = (openCases.json() as ReportPage).rows;
    assert.equal(stillOpen.length, 1);
    assert.equal(stillOpen[0]?.remittanceId, openTransfer);
    assert.equal(stillOpen[0]?.firstReviewAt, null);
    assert.equal(numberOrNull(stillOpen[0]?.queueWaitMinutes ?? null), null);
    assert.equal(stillOpen[0]?.elapsedKind, "open");
    const openCaseId = stillOpen[0]?.caseId ?? "";
    const openRevision = ((await app.inject({ method: "GET", url: "/compliance/cases", headers: authA })).json() as Array<{ id: string; transferRevision: number }>)
      .find((item) => item.id === openCaseId)?.transferRevision;
    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${openCaseId}/decision`,
      headers: authA,
      payload: { action: "REQUEST_INFORMATION", reason: "PRIVATE-NOTE-do-not-export", transferRevision: openRevision },
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/compliance/cases/${openCaseId}/information`,
      headers: authB,
      payload: { reason: "Invoice received" },
    })).statusCode, 200);
    const waiting = await detail(app, authA, openCaseId);
    assert.equal(numberOrNull(waiting.awaitingInformationMinutes) === null, false);
    assert.ok((numberOrNull(waiting.elapsedMinutes) ?? -1) + 0.000001 >= (numberOrNull(waiting.awaitingInformationMinutes) ?? 0));

    await admin.query(`UPDATE app.sub_agents SET name = 'Renamed Desk' WHERE id = $1`, [sendingBranch]);
    await admin.query(`UPDATE app.customers SET residence_country = 'GB', residence_region = 'Moved' WHERE id = $1`, [senderId]);
    const afterRename = await detail(app, authA, caseId);
    assert.equal(afterRename.sendingBranchName, "Market Desk");
    assert.equal(afterRename.corridorCode, "US-KE");
    assert.equal(afterRename.originCountry, "US");
    assert.equal(afterRename.senderName, "Ada Sender");

    const denied = await app.inject({ method: "GET", url: "/compliance/case-report/export", headers: authSender });
    assert.equal(denied.statusCode, 404, denied.body);
    assert.equal(await exportAudits(admin), 0);
    const exported = await app.inject({
      method: "GET",
      url: "/compliance/case-report/export",
      headers: authA,
    });
    assert.equal(exported.statusCode, 200, exported.body);
    assert.match(exported.headers["content-type"] ?? "", /text\/csv/);
    assert.match(exported.body, /America\/Chicago/);
    assert.match(exported.body, /Africa\/Nairobi/);
    assert.match(exported.body, /Cleared after handoff/);
    assert.match(exported.body, /queued_at/);
    assert.equal(exported.body.includes("PRIVATE-NOTE-do-not-export"), false);
    assert.equal(exported.body.includes("documentNumber"), false);
    assert.equal(exported.body.split("\r\n").length, 3);
    assert.equal(await exportAudits(admin), 1);
    assert.equal(await caseCountForTransfer(admin, transferId), 1);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});

async function caseCount(admin: pg.Client): Promise<number> {
  const result = await admin.query<{ count: number }>(`SELECT count(*)::int AS count FROM app.compliance_cases`);
  return result.rows[0]?.count ?? 0;
}

async function caseCountForTransfer(admin: pg.Client, transferId: string): Promise<number> {
  const result = await admin.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM app.compliance_cases WHERE remittance_id = $1`,
    [transferId],
  );
  return result.rows[0]?.count ?? 0;
}

async function queuedCount(admin: pg.Client, transferId: string): Promise<number> {
  const result = await admin.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM app.compliance_case_events AS event
     JOIN app.compliance_cases AS case_row ON case_row.id = event.case_id
     WHERE case_row.remittance_id = $1 AND event.action = 'QUEUED'`,
    [transferId],
  );
  return result.rows[0]?.count ?? 0;
}

async function exportAudits(admin: pg.Client): Promise<number> {
  const result = await admin.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM app.audit_events WHERE action = 'compliance_case_report_export'`,
  );
  return result.rows[0]?.count ?? 0;
}

async function detail(
  app: ReturnType<typeof buildApp>,
  headers: Record<string, string>,
  caseId: string,
): Promise<ReportDetail> {
  const response = await app.inject({ method: "GET", url: `/compliance/case-report/${caseId}`, headers });
  assert.equal(response.statusCode, 200, response.body);
  return response.json() as ReportDetail;
}
