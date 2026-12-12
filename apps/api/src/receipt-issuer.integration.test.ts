import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createScriptedPayoutProvider } from "./payout-provider";
import { createFixedScanner } from "./scanner";
import { buildApp } from "./server";
import { createPrivateMemoryStorage } from "./storage";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "receipt-issuer-integration-secret";
const callbackSecret = "receipt-issuer-callback-secret";

const tenantA = "c8111111-1111-4111-8111-0000000000a1";
const tenantB = "c8111111-1111-4111-8111-0000000000b1";
const outletA = "c8111111-1111-4111-8111-0000000000a2";
const branchA = "c8111111-1111-4111-8111-0000000000a3";
const subA = "c8111111-1111-4111-8111-0000000000a4";
const bare = "c8111111-1111-4111-8111-0000000000a5";
const outletB = "c8111111-1111-4111-8111-0000000000b2";
const admin1 = "c8111111-1111-4111-8111-000000000011";
const admin1Auth = "c8111111-1111-4111-8111-000000000012";
const admin2 = "c8111111-1111-4111-8111-000000000021";
const admin2Auth = "c8111111-1111-4111-8111-000000000022";
const financeUser = "c8111111-1111-4111-8111-000000000031";
const financeAuth = "c8111111-1111-4111-8111-000000000032";
const operatorAUser = "c8111111-1111-4111-8111-000000000041";
const operatorAAuth = "c8111111-1111-4111-8111-000000000042";
const operatorAMembership = "c8111111-1111-4111-8111-000000000043";
const operatorBranchUser = "c8111111-1111-4111-8111-000000000051";
const operatorBranchAuth = "c8111111-1111-4111-8111-000000000052";
const operatorBranchMembership = "c8111111-1111-4111-8111-000000000053";
const operatorPayoutUser = "c8111111-1111-4111-8111-000000000061";
const operatorPayoutAuth = "c8111111-1111-4111-8111-000000000062";
const operatorPayoutMembership = "c8111111-1111-4111-8111-000000000063";
const operatorBareUser = "c8111111-1111-4111-8111-000000000071";
const operatorBareAuth = "c8111111-1111-4111-8111-000000000072";
const operatorBareMembership = "c8111111-1111-4111-8111-000000000073";
const operatorBUser = "c8111111-1111-4111-8111-000000000081";
const operatorBAuth = "c8111111-1111-4111-8111-000000000082";
const operatorBMembership = "c8111111-1111-4111-8111-000000000083";
const documentId = "c8111111-1111-4111-8111-000000000091";

const hidden = [
  "Unapproved Draft Title",
  "private-issuer@example.test",
  "passport-scan.pdf",
  "SECRET-TAX-77",
  "Platform Holdings PLC",
  "Live Column Name",
];

type Version = { id: string; receiptType: string; status: string };
type Issued = { lines: string[]; legalName?: string; outletName?: string; issuerAddress?: string; templateVersionId: string };

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("local issuer snapshots stay on the receipt that was issued", { skip }, async () => {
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
    receiptIssuers: database.receiptIssuers,
    agentSetup: database.agentSetup,
    storage: createPrivateMemoryStorage(),
    scanner: createFixedScanner("clean"),
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret,
    fakeVerifierEnabled: true,
  });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(`UPDATE app.currencies SET is_enabled = false WHERE code <> 'USD'`);
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.platform_companies (
         legal_name, registration_number, email, phone, address_line1, locality, country_code, timezone, default_currency_code
       ) VALUES (
         'Platform Holdings PLC', 'PLATFORM-REG-1', 'platform@example.com', '+10000000001',
         '1 Platform Street', 'Nairobi', 'KE', 'Africa/Nairobi', 'USD'
       )
       ON CONFLICT (singleton) DO UPDATE SET legal_name = EXCLUDED.legal_name`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (
         id, code, name, legal_name, status, sending_currency_code, compliance_timezone
       ) VALUES
         ($1, 'agent-a', 'Agent A', 'Live Column Name', 'ACTIVE', 'USD', 'Africa/Nairobi'),
         ($2, 'agent-b', 'Agent B', 'Live Column Name', 'ACTIVE', 'USD', 'Africa/Nairobi')`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, legal_relationship, status) VALUES
         ($1, $5, 'desk-a', 'Agent A Desk', NULL, 'ACTIVE'),
         ($2, $5, 'westlands', 'Westlands Desk', 'BRANCH_OF_MAIN_AGENT', 'ACTIVE'),
         ($3, $5, 'registry', 'Registry Desk', 'SEPARATELY_REGISTERED_SUB_AGENT', 'ACTIVE'),
         ($4, $5, 'bare', 'Bare Desk', NULL, 'ACTIVE'),
         ($6, $7, 'desk-b', 'Agent B Desk', NULL, 'ACTIVE')`,
      [outletA, branchA, subA, bare, tenantA, outletB, tenantB],
    );
    await admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor) VALUES
         ($1, $2, 'USD', 5000000),
         ($1, $3, 'USD', 5000000),
         ($1, $4, 'USD', 5000000),
         ($1, $5, 'USD', 5000000),
         ($6, $7, 'USD', 5000000)`,
      [tenantA, outletA, branchA, subA, bare, tenantB, outletB],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Admin One'), ($3, $4, 'Admin Two'), ($5, $6, 'Finance'),
         ($7, $8, 'Operator A'), ($9, $10, 'Branch Operator'), ($11, $12, 'Payout Operator'),
         ($13, $14, 'Bare Operator'), ($15, $16, 'Operator B')`,
      [
        admin1, admin1Auth, admin2, admin2Auth, financeUser, financeAuth,
        operatorAUser, operatorAAuth, operatorBranchUser, operatorBranchAuth,
        operatorPayoutUser, operatorPayoutAuth, operatorBareUser, operatorBareAuth,
        operatorBUser, operatorBAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $6, $7, $8, 'OPERATOR'),
         ($2, $6, $9, $10, 'OPERATOR'),
         ($3, $6, $11, $12, 'OPERATOR'),
         ($4, $6, $13, $14, 'OPERATOR'),
         ($5, $15, $16, $17, 'OPERATOR')`,
      [
        operatorAMembership, operatorBranchMembership, operatorPayoutMembership, operatorBareMembership, operatorBMembership,
        tenantA, outletA, operatorAUser, branchA, operatorBranchUser, subA, operatorPayoutUser, bare, operatorBareUser,
        tenantB, outletB, operatorBUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES
         ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN'), ($3, 'PLATFORM_FINANCE')`,
      [admin1, admin2, financeUser],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (
         main_agent_id, sub_agent_id, status, draft_legal_name, approved_legal_name, approved_trading_name,
         approved_email, approved_address_line1, approved_locality, approved_country_code, approved_at
       ) VALUES
         ($1, NULL, 'APPROVED', 'Unapproved Draft Title', 'Agent A Legal Ltd', 'Agent A Trading',
          'private-issuer@example.test', '12 Old Street', 'Nairobi', 'KE', clock_timestamp()),
         ($2, NULL, 'APPROVED', 'Unapproved Draft Title', 'Agent B Legal Ltd', NULL,
          NULL, '4 B Street', 'Kampala', 'UG', clock_timestamp())`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (
         main_agent_id, sub_agent_id, status, approved_legal_relationship, approved_outlet_name, approved_at
       ) VALUES ($1, $2, 'APPROVED', 'BRANCH_OF_MAIN_AGENT', 'Westlands Desk', clock_timestamp())`,
      [tenantA, branchA],
    );
    await admin.query(
      `INSERT INTO app.agent_legal_cases (
         main_agent_id, sub_agent_id, status, approved_legal_relationship, approved_legal_name,
         approved_outlet_name, approved_address_line1, approved_locality, approved_country_code, approved_at
       ) VALUES (
         $1, $2, 'APPROVED', 'SEPARATELY_REGISTERED_SUB_AGENT', 'Sub Agent Registry Ltd',
         'Registry Desk', '4 Registry Lane', 'Nairobi', 'KE', clock_timestamp()
       )`,
      [tenantA, subA],
    );
    await admin.query(
      `INSERT INTO app.organization_registrations (
         main_agent_id, registration_type, issuing_authority, jurisdiction_country, identifier,
         verification_status, lifecycle, created_by
       ) VALUES
         ($1, 'BUSINESS_REGISTRATION', 'Registrar', 'KE', 'KE-BN-100', 'VERIFIED', 'APPROVED', $2),
         ($1, 'TAX_ID', 'Revenue', 'KE', 'SECRET-TAX-77', 'VERIFIED', 'APPROVED', $2)`,
      [tenantA, admin1],
    );
    await admin.query(
      `INSERT INTO app.agent_documents (
         id, main_agent_id, document_code, object_key, storage_bucket, file_name, content_type,
         byte_size, bytes_received, scan_status, review_status, actor_user_id
       ) VALUES (
         $1, $2, 'CERTIFICATE', 'aabbccddeeff00112233445566778899', 'final', 'passport-scan.pdf',
         'application/pdf', 4, true, 'CLEAN', 'APPROVED', $3
       )`,
      [documentId, tenantA, admin1],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, version_number, status, single_mode, monthly_mode,
         currency_code, timezone, effective_on, created_by, published_by, published_at
       ) VALUES
         ($1, 'US', 1, 'PUBLISHED', 'NO_THRESHOLD', 'NO_THRESHOLD', 'USD', 'Africa/Nairobi', DATE '2026-01-01', $3, $4, clock_timestamp()),
         ($2, 'US', 1, 'PUBLISHED', 'NO_THRESHOLD', 'NO_THRESHOLD', 'USD', 'Africa/Nairobi', DATE '2026-01-01', $3, $4, clock_timestamp())`,
      [tenantA, tenantB, admin1, admin2],
    );

    const tokenAdmin1 = await sign(admin1Auth);
    const tokenAdmin2 = await sign(admin2Auth);
    const tokenFinance = await sign(financeAuth);
    const tokenA = await sign(operatorAAuth);
    const tokenBranch = await sign(operatorBranchAuth);
    const tokenPayout = await sign(operatorPayoutAuth);
    const tokenBare = await sign(operatorBareAuth);
    const tokenB = await sign(operatorBAuth);
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    async function draftTemplate(body: Record<string, unknown>): Promise<Version> {
      const created = await app.inject({
        method: "POST",
        url: "/receipt-issuers",
        headers: auth(tokenAdmin1),
        payload: body,
      });
      assert.equal(created.statusCode, 200, created.body);
      const rows = created.json() as Version[];
      const draft = rows.filter((row) => row.receiptType === body.receiptType && row.status === "DRAFT").at(-1);
      assert.ok(draft);
      return draft;
    }

    async function publish(versionId: string): Promise<void> {
      const published = await app.inject({
        method: "POST",
        url: `/receipt-issuers/${versionId}/publication`,
        headers: auth(tokenAdmin2),
      });
      assert.equal(published.statusCode, 200, published.body);
    }

    const fields = {
      showLegalName: true,
      showTradingName: true,
      showIssuerAddress: true,
      showOutletName: true,
      showOutletAddress: false,
      registrationCodes: ["BUSINESS_REGISTRATION"],
      notice: "Demonstration receipt",
    };
    const agentASend = await draftTemplate({ ...fields, outletSubAgentId: outletA, receiptType: "SEND", issuerSubAgentId: null });
    const preview = await app.inject({
      method: "GET",
      url: `/receipt-issuers/${agentASend.id}/preview`,
      headers: auth(tokenAdmin1),
    });
    assert.equal(preview.statusCode, 200, preview.body);
    const previewBody = preview.json() as { outcome: string; display?: { lines?: string[] } };
    assert.equal(previewBody.outcome, "ready");
    const previewText = previewBody.display?.lines?.join("\n") ?? "";
    assert.match(previewText, /Agent A Legal Ltd/);
    assert.match(previewText, /12 Old Street/);
    assert.match(previewText, /KE-BN-100/);
    for (const secretText of hidden) {
      assert.equal(previewText.includes(secretText), false, secretText);
    }
    const ownPublish = await app.inject({
      method: "POST",
      url: `/receipt-issuers/${agentASend.id}/publication`,
      headers: auth(tokenAdmin1),
    });
    assert.equal(ownPublish.statusCode, 200, ownPublish.body);
    assert.equal((ownPublish.json() as Version[]).find((row) => row.id === agentASend.id)?.status, "PUBLISHED");
    const operatorDraft = await app.inject({
      method: "POST",
      url: "/receipt-issuers",
      headers: auth(tokenA),
      payload: { ...fields, outletSubAgentId: outletA, receiptType: "PAYOUT", issuerSubAgentId: null },
    });
    assert.equal(operatorDraft.statusCode, 403, operatorDraft.body);
    await publish((await draftTemplate({
      ...fields, outletSubAgentId: outletB, receiptType: "SEND", issuerSubAgentId: null, registrationCodes: [],
    })).id);
    await publish((await draftTemplate({
      ...fields,
      outletSubAgentId: branchA,
      receiptType: "SEND",
      issuerSubAgentId: null,
      showTradingName: false,
      registrationCodes: [],
      notice: null,
    })).id);
    const branchAsIssuer = await draftTemplate({
      ...fields,
      outletSubAgentId: branchA,
      receiptType: "PAYOUT",
      issuerSubAgentId: branchA,
      registrationCodes: [],
    });
    const branchPreview = await app.inject({
      method: "GET",
      url: `/receipt-issuers/${branchAsIssuer.id}/preview`,
      headers: auth(tokenAdmin2),
    });
    assert.equal((branchPreview.json() as { outcome: string }).outcome, "issuer_not_approved");
    const branchPublish = await app.inject({
      method: "POST",
      url: `/receipt-issuers/${branchAsIssuer.id}/publication`,
      headers: auth(tokenAdmin2),
    });
    assert.equal(branchPublish.statusCode, 409, branchPublish.body);
    assert.equal((branchPublish.json() as { error: string }).error, "issuer_not_approved");

    async function person(token: string, purpose: "SEND" | "PAYOUT", e164: string, givenName: string, familyName: string, reuse?: string) {
      const session = await app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers: auth(token),
        payload: { purpose, e164, givenName, familyName },
      });
      assert.equal(session.statusCode, 201, session.body);
      const approved = await app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers: auth(token),
        payload: reuse ? { decision: "reuse", customerReference: reuse } : { decision: "create" },
      });
      assert.equal(approved.statusCode, 200, approved.body);
      const customer = approved.json() as { customerId: string; customerReference: string };
      await admin.query(`UPDATE app.customers SET residence_country = 'US' WHERE id = $1`, [customer.customerId]);
      return customer;
    }

    async function commitTransfer(token: string, senderId: string, receiverId: string, key: string): Promise<string> {
      const draft = await app.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...auth(token), "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: senderId, receiverCustomerId: receiverId, sourceAmountMinor: 1000, feeMinor: 0 },
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const id = (draft.json() as { id: string }).id;
      const ready = await app.inject({ method: "GET", url: `/transfers/${id}/draft`, headers: auth(token) });
      assert.equal(ready.statusCode, 200, ready.body);
      return id;
    }

    const bareSender = await person(tokenBare, "SEND", "+15551001001", "Bare", "Sender");
    const bareReceiver = await person(tokenBare, "SEND", "+15551001002", "Bare", "Receiver");
    const bareDraft = await app.inject({
      method: "POST",
      url: "/transfers",
      headers: { ...auth(tokenBare), "idempotency-key": "bare-draft" },
      payload: { senderCustomerId: bareSender.customerId, receiverCustomerId: bareReceiver.customerId, sourceAmountMinor: 1000, feeMinor: 0 },
    });
    assert.equal(bareDraft.statusCode, 200, bareDraft.body);
    const bareId = (bareDraft.json() as { id: string }).id;
    const bareReady = await app.inject({ method: "GET", url: `/transfers/${bareId}/draft`, headers: auth(tokenBare) });
    assert.equal((bareReady.json() as { sendReceiptReady: boolean }).sendReceiptReady, false);
    assert.equal((await app.inject({ method: "POST", url: `/transfers/${bareId}/review`, headers: auth(tokenBare) })).statusCode, 200);
    const blocked = await app.inject({
      method: "POST",
      url: `/transfers/${bareId}/commit`,
      headers: { ...auth(tokenBare), "idempotency-key": "bare-commit" },
    });
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal((blocked.json() as { error: string }).error, "issuer_setup_required");
    const holds = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.funding_holds WHERE remittance_id = $1`,
      [bareId],
    );
    assert.equal(holds.rows[0]?.count, 0);

    for (const mainAgentId of [tenantA, tenantB]) {
      const topped = await app.inject({
        method: "POST",
        url: `/main-agents/${mainAgentId}/top-ups`,
        headers: { ...auth(tokenFinance), "idempotency-key": `fund-${mainAgentId}` },
        payload: { amountMinor: 500000, currencyCode: "USD" },
      });
      assert.equal(topped.statusCode, 200, topped.body);
    }

    async function issued(token: string, id: string, type: "SEND" | "PAYOUT"): Promise<Issued> {
      const print = await app.inject({
        method: "GET",
        url: `/transfers/${id}/issued-receipt?type=${type}`,
        headers: auth(token),
      });
      assert.equal(print.statusCode, 200, print.body);
      assert.equal(print.headers["cache-control"], "no-store");
      const body = print.json() as Issued;
      const pdf = await app.inject({
        method: "GET",
        url: `/transfers/${id}/issued-receipt.pdf?type=${type}`,
        headers: auth(token),
      });
      assert.equal(pdf.statusCode, 200, pdf.body);
      assert.match(String(pdf.headers["content-type"]), /application\/pdf/);
      const raw = pdf.rawPayload.toString("utf8");
      for (const line of body.lines) {
        assert.equal(raw.includes(line), true, line);
      }
      const printed = `${JSON.stringify(body)}\n${raw}`;
      for (const secretText of hidden) {
        assert.equal(printed.includes(secretText), false, secretText);
      }
      return body;
    }

    async function send(token: string, senderId: string, receiverId: string, key: string): Promise<string> {
      const id = await commitTransfer(token, senderId, receiverId, key);
      assert.equal((await app.inject({ method: "GET", url: `/transfers/${id}/draft`, headers: auth(token) })).json().sendReceiptReady, true);
      assert.equal((await app.inject({ method: "POST", url: `/transfers/${id}/review`, headers: auth(token) })).statusCode, 200);
      const committed = await app.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...auth(token), "idempotency-key": `${key}-commit` },
      });
      assert.equal(committed.statusCode, 200, committed.body);
      return id;
    }

    const senderA = await person(tokenA, "SEND", "+15551002001", "Amina", "Sender");
    const receiverA = await person(tokenA, "SEND", "+15551002002", "Nora", "Receiver");
    const first = await send(tokenA, senderA.customerId, receiverA.customerId, "agent-a-first");
    const firstReceipt = await issued(tokenA, first, "SEND");
    assert.equal(firstReceipt.legalName, "Agent A Legal Ltd");
    assert.match(firstReceipt.issuerAddress ?? "", /12 Old Street/);
    assert.equal(firstReceipt.lines.some((line) => line.includes("KE-BN-100")), true);
    const visible = await app.inject({ method: "GET", url: `/transfers/${first}`, headers: auth(tokenA) });
    assert.equal((visible.json() as { businessName: string }).businessName, "Agent A Legal Ltd");

    await admin.query(
      `UPDATE app.agent_legal_cases
       SET approved_address_line1 = '88 New Avenue', draft_legal_name = 'Changed Draft'
       WHERE main_agent_id = $1 AND sub_agent_id IS NULL`,
      [tenantA],
    );
    const second = await send(tokenA, senderA.customerId, receiverA.customerId, "agent-a-second");
    const reprint = await issued(tokenA, first, "SEND");
    const nextReceipt = await issued(tokenA, second, "SEND");
    assert.match(reprint.issuerAddress ?? "", /12 Old Street/);
    assert.equal((reprint.issuerAddress ?? "").includes("88 New Avenue"), false);
    assert.match(nextReceipt.issuerAddress ?? "", /88 New Avenue/);
    assert.equal(reprint.templateVersionId, firstReceipt.templateVersionId);

    const senderBranch = await person(tokenBranch, "SEND", "+15551003001", "Branch", "Sender");
    const receiverBranch = await person(tokenBranch, "SEND", "+15551003002", "Branch", "Receiver");
    const branchTransfer = await send(tokenBranch, senderBranch.customerId, receiverBranch.customerId, "branch");
    const branchReceipt = await issued(tokenBranch, branchTransfer, "SEND");
    assert.equal(branchReceipt.legalName, "Agent A Legal Ltd");
    assert.equal(branchReceipt.outletName, "Westlands Desk");

    const senderB = await person(tokenB, "SEND", "+15551004001", "Agent", "Bee");
    const receiverB = await person(tokenB, "SEND", "+15551004002", "Agent", "BeeReceiver");
    const agentBTransfer = await send(tokenB, senderB.customerId, receiverB.customerId, "agent-b");
    const agentBReceipt = await issued(tokenB, agentBTransfer, "SEND");
    assert.equal(agentBReceipt.legalName, "Agent B Legal Ltd");
    assert.equal((await app.inject({ method: "GET", url: `/transfers/${agentBTransfer}`, headers: auth(tokenA) })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: `/transfers/${agentBTransfer}/issued-receipt?type=SEND`,
      headers: auth(tokenA),
    })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: `/main-agents/${tenantA}/agent-documents/${documentId}/file`,
      headers: auth(tokenA),
    })).statusCode, 404);

    const payoutSender = await person(tokenA, "SEND", "+15551005001", "Payout", "Sender");
    const payoutReceiver = await person(tokenA, "SEND", "+15551005002", "Payout", "Receiver");
    await person(tokenPayout, "PAYOUT", "+15551005002", "Payout", "Receiver", payoutReceiver.customerReference);
    const payoutTransfer = await send(tokenA, payoutSender.customerId, payoutReceiver.customerId, "payout-send");
    await admin.query(
      `UPDATE app.remittances SET purpose_code = 'FAMILY_SUPPORT', purpose_label = 'Family support' WHERE id = $1`,
      [payoutTransfer],
    );
    const submitted = await app.inject({
      method: "POST",
      url: `/transfers/${payoutTransfer}/submission`,
      headers: { ...auth(tokenA), "idempotency-key": "payout-submit" },
    });
    assert.equal(submitted.statusCode, 200, submitted.body);
    await admin.query(
      `INSERT INTO app.customer_documents (
         main_agent_id, customer_id, document_type, issuing_country, object_key,
         storage_bucket, file_name, content_type, byte_size, bytes_received,
         scan_status, review_status, recorded_legal_name, single_name_review,
         identity_given_name, identity_family_name, actor_user_id
       ) VALUES (
         $1, $2, 'NATIONAL_ID', 'KE', 'bbccddee00112233445566778899bbcc',
         'final', 'id.png', 'image/png', 8, true,
         'CLEAN', 'UNREVIEWED', 'Payout Receiver', false,
         'Payout', 'Receiver', $3
       )`,
      [tenantA, payoutReceiver.customerId, operatorPayoutUser],
    );
    const payoutPreview = await app.inject({
      method: "GET",
      url: `/transfers/${payoutTransfer}/payout`,
      headers: auth(tokenPayout),
    });
    assert.equal(payoutPreview.statusCode, 200, payoutPreview.body);
    assert.equal((payoutPreview.json() as { payoutReceiptReady: boolean }).payoutReceiptReady, false);
    const blockedPayout = await app.inject({
      method: "POST",
      url: `/transfers/${payoutTransfer}/payout`,
      headers: auth(tokenPayout),
    });
    assert.equal(blockedPayout.statusCode, 409, blockedPayout.body);
    assert.equal((blockedPayout.json() as { error: string }).error, "issuer_setup_required");
    const payoutRows = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE remittance_id = $1 AND side = 'PAYOUT'`,
      [payoutTransfer],
    );
    assert.equal(payoutRows.rows[0]?.count, 0);
    await publish((await draftTemplate({
      outletSubAgentId: subA,
      receiptType: "PAYOUT",
      issuerSubAgentId: subA,
      showLegalName: true,
      showTradingName: false,
      showIssuerAddress: true,
      showOutletName: true,
      showOutletAddress: false,
      registrationCodes: [],
      notice: null,
    })).id);
    const performed = await app.inject({
      method: "POST",
      url: `/transfers/${payoutTransfer}/payout`,
      headers: auth(tokenPayout),
    });
    assert.equal(performed.statusCode, 200, performed.body);
    const payoutReceipt = await issued(tokenPayout, payoutTransfer, "PAYOUT");
    assert.equal(payoutReceipt.legalName, "Sub Agent Registry Ltd");
    assert.equal(payoutReceipt.outletName, "Registry Desk");
    const sendReceipt = await issued(tokenA, payoutTransfer, "SEND");
    assert.equal(sendReceipt.legalName, "Agent A Legal Ltd");
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
