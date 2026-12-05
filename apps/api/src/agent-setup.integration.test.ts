import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createFixedScanner } from "./scanner";
import { buildApp } from "./server";
import { createPrivateMemoryStorage } from "./storage";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "agent-setup-secret";
const prefix = "f7111111-1111-4111-8111-111111111";
const kenya = `${prefix}010`;
const other = `${prefix}020`;
const tanzania = `${prefix}030`;
const desk = `${prefix}011`;
const otherDesk = `${prefix}021`;
const tanzaniaDesk = `${prefix}031`;
const makerUser = `${prefix}101`;
const makerAuth = `${prefix}102`;
const approverUser = `${prefix}103`;
const approverAuth = `${prefix}104`;
const adminUser = `${prefix}105`;
const adminAuth = `${prefix}106`;
const reviewerUser = `${prefix}107`;
const reviewerAuth = `${prefix}108`;
const operatorUser = `${prefix}109`;
const operatorAuth = `${prefix}110`;
const otherUser = `${prefix}111`;
const otherAuth = `${prefix}112`;
const adminMembership = `${prefix}201`;
const operatorMembership = `${prefix}202`;
const otherMembership = `${prefix}203`;
const sender = `${prefix}301`;
const receiver = `${prefix}302`;
const historical = `${prefix}401`;
const fresh = `${prefix}402`;
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("an agent legal setup is reviewed without publishing a draft name or another tenant's file", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    customers: database.customers,
    agentLegal: database.agentLegal,
    agentSetup: database.agentSetup,
    storage: createPrivateMemoryStorage(),
    scanner: createFixedScanner("clean"),
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.platform_companies (
         legal_name, registration_number, email, phone, address_line1, locality, country_code, timezone, default_currency_code
       ) VALUES (
         'Platform Holdings', 'PLATFORM-REG-1', 'platform@example.com', '+10000000001',
         '1 Platform Street', 'Nairobi', 'KE', 'Africa/Nairobi', 'USD'
       )`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, status, sending_currency_code, compliance_timezone) VALUES
         ($1, 'kenya-desk', 'Kenya Desk', 'ACTIVE', 'USD', 'Africa/Nairobi'),
         ($2, 'other-desk', 'Other Desk', 'ACTIVE', 'USD', 'Africa/Nairobi'),
         ($3, 'tanzania-desk', 'Tanzania Desk', 'ACTIVE', 'USD', 'Africa/Nairobi')`,
      [kenya, other, tanzania],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status) VALUES
         ($1, $2, 'desk', 'Desk', 'ACTIVE'),
         ($3, $4, 'desk', 'Other Desk', 'ACTIVE'),
         ($5, $6, 'desk', 'Tanzania Desk', 'ACTIVE')`,
      [desk, kenya, otherDesk, other, tanzaniaDesk, tanzania],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Policy maker'), ($3, $4, 'Policy approver'), ($5, $6, 'Kenya admin'),
         ($7, $8, 'Legal reviewer'), ($9, $10, 'Receipt operator'), ($11, $12, 'Other admin')`,
      [makerUser, makerAuth, approverUser, approverAuth, adminUser, adminAuth, reviewerUser, reviewerAuth, operatorUser, operatorAuth, otherUser, otherAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $2, $3, $4, 'MAIN_ADMIN'),
         ($5, $2, $3, $6, 'OPERATOR'),
         ($7, $8, $9, $10, 'MAIN_ADMIN')`,
      [adminMembership, kenya, desk, adminUser, operatorMembership, operatorUser, otherMembership, other, otherDesk, otherUser],
    );
    const maker = { authorization: `Bearer ${await sign(makerAuth)}` };
    const approver = { authorization: `Bearer ${await sign(approverAuth)}` };
    const kenyaAdmin = { authorization: `Bearer ${await sign(adminAuth)}` };
    const reviewer = { authorization: `Bearer ${await sign(reviewerAuth)}` };
    const operator = { authorization: `Bearer ${await sign(operatorAuth)}` };
    const otherAdmin = { authorization: `Bearer ${await sign(otherAuth)}` };

    const rule = {
      title: "Kenya demonstration",
      jurisdictionCountry: "KE",
      jurisdictionRegion: null,
      jurisdictionBasis: "BUSINESS_REGISTRATION",
      entityType: "MAIN_AGENT",
      legalRelationship: null,
      noDocumentsRequired: false,
      expiryRestriction: "BLOCK_NEW_TRANSFERS",
      demonstration: true,
      items: [
        { kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" },
        { kind: "DOCUMENT", code: "CERTIFICATE", requirement: "REQUIRED" },
      ],
    };
    const draftRule = await app.inject({ method: "POST", url: "/agent-requirements", headers: { ...maker, "content-type": "application/json" }, payload: rule });
    assert.equal(draftRule.statusCode, 200, draftRule.body);
    const published = await app.inject({ method: "POST", url: `/agent-requirements/${draftRule.json().id}/publication`, headers: maker });
    assert.equal(published.statusCode, 200, published.body);
    const tanzaniaRule = await app.inject({
      method: "POST",
      url: "/agent-requirements",
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        ...rule,
        title: "Tanzania no-document demonstration",
        jurisdictionCountry: "TZ",
        noDocumentsRequired: true,
        expiryRestriction: "NONE",
        items: [{ kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "NOT_APPLICABLE" }],
      },
    });
    assert.equal(tanzaniaRule.statusCode, 200, tanzaniaRule.body);
    assert.equal((await app.inject({ method: "POST", url: `/agent-requirements/${tanzaniaRule.json().id}/publication`, headers: maker })).statusCode, 200);
    await admin.query(
      `INSERT INTO app.country_catalog (code, name)
       SELECT 'KE', 'Kenya' WHERE NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE code = 'KE')`,
    );
    await admin.query(
      `INSERT INTO app.country_catalog (code, name)
       SELECT 'TZ', 'Tanzania' WHERE NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE code = 'TZ')`,
    );
    await admin.query(
      `INSERT INTO app.city_catalog (country_code, name, timezone, created_by)
       SELECT 'KE', 'Nairobi', 'Africa/Nairobi', $1::uuid
       WHERE NOT EXISTS (
         SELECT 1 FROM app.city_catalog WHERE country_code = 'KE' AND lower(btrim(name)) = 'nairobi'
       )`,
      [makerUser],
    );
    await admin.query(
      `INSERT INTO app.city_catalog (country_code, name, timezone, created_by)
       SELECT 'TZ', 'Nairobi', 'Africa/Nairobi', $1::uuid
       WHERE NOT EXISTS (
         SELECT 1 FROM app.city_catalog WHERE country_code = 'TZ' AND lower(btrim(name)) = 'nairobi'
       )`,
      [makerUser],
    );

    const profile = {
      legalName: "Approved Kenya Ltd",
      tradingName: "Approved Kenya",
      email: "kenya@example.com",
      phone: "+254700000001",
      addressLine1: "10 Kimathi Street",
      locality: "Nairobi",
      region: null,
      countryCode: "KE",
    };
    const opened = await app.inject({ method: "GET", url: `/main-agents/${kenya}/legal-setup`, headers: kenyaAdmin });
    assert.equal(opened.statusCode, 200, opened.body);
    assert.equal(opened.json().displayStatus, "Setup required");
    const saved = await app.inject({
      method: "PUT",
      url: `/main-agents/${kenya}/legal-setup`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: profile,
    });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(saved.json().displayStatus, "Draft");
    assert.equal(saved.json().checklist.items.find((item: { code: string }) => item.code === "CERTIFICATE").appliesBecause, "Registration country");
    assert.equal(saved.json().checklist.items.some((item: { missing: boolean }) => item.missing), true);
    assert.equal(saved.body.includes("objectKey"), false);
    const live = await admin.query("SELECT legal_name FROM app.main_agents WHERE id = $1", [kenya]);
    assert.equal(live.rows[0].legal_name, null);

    const registration = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/legal-setup/registrations`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: { registrationType: "BUSINESS_REGISTRATION", issuingAuthority: "Kenya demonstration registrar", identifier: "KE-BN-100", expiresOn: "2099-01-01" },
    });
    assert.equal(registration.statusCode, 200, registration.body);
    assert.equal(registration.json().checklist.items.find((item: { code: string }) => item.code === "CERTIFICATE").missing, true);
    const upload = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/agent-documents`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: { documentCode: "CERTIFICATE", fileName: "kenya-certificate.pdf", contentType: "application/pdf", byteSize: pdf.length },
    });
    assert.equal(upload.statusCode, 200, upload.body);
    const stored = await app.inject({
      method: "PUT",
      url: "/agent-document-uploads",
      headers: { ...kenyaAdmin, "content-type": "application/pdf", "upload-token": upload.json().uploadToken },
      payload: pdf,
    });
    assert.equal(stored.statusCode, 200, stored.body);
    assert.equal(stored.json().scanStatus, "CLEAN");
    const documentId = upload.json().documentId as string;
    const replacement = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/agent-documents`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: { documentCode: "CERTIFICATE", fileName: "kenya-certificate-2.pdf", contentType: "application/pdf", byteSize: pdf.length, previousDocumentId: documentId },
    });
    assert.equal(replacement.statusCode, 200, replacement.body);
    assert.equal((await app.inject({
      method: "PUT",
      url: "/agent-document-uploads",
      headers: { ...kenyaAdmin, "content-type": "application/pdf", "upload-token": replacement.json().uploadToken },
      payload: pdf,
    })).statusCode, 200);
    const versions = await admin.query("SELECT COUNT(*)::int AS n FROM app.agent_documents WHERE main_agent_id = $1", [kenya]);
    assert.equal(versions.rows[0].n, 2);

    const submitted = await app.inject({ method: "POST", url: `/main-agents/${kenya}/legal-setup/submission`, headers: kenyaAdmin });
    assert.equal(submitted.statusCode, 200, submitted.body);
    assert.equal(submitted.json().displayStatus, "Pending review");
    const ownDecision = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/legal-setup/decision`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: { decision: "APPROVED" },
    });
    assert.equal(ownDecision.statusCode, 200, ownDecision.body);
    assert.equal(ownDecision.json().displayStatus, "Approved");
    assert.equal(ownDecision.json().receiptName, "Approved Kenya Ltd");
    assert.equal((await app.inject({ method: "GET", url: `/main-agents/${kenya}/agent-documents/${documentId}/file`, headers: operator })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: `/main-agents/${kenya}/legal-setup`, headers: operator })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: `/main-agents/${kenya}/agent-documents/${documentId}/file`, headers: otherAdmin })).statusCode, 404);
    const granted = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/legal-review-grants`,
      headers: { ...maker, "content-type": "application/json" },
      payload: { appUserId: reviewerUser },
    });
    assert.equal(granted.statusCode, 200, granted.body);
    const file = await app.inject({ method: "GET", url: `/main-agents/${kenya}/agent-documents/${replacement.json().documentId}/file`, headers: reviewer });
    assert.equal(file.statusCode, 200, file.body);
    assert.equal(file.headers["cache-control"], "no-store");
    assert.equal(String(file.body).includes("http"), false);
    const secondDecision = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/legal-setup/decision`,
      headers: { ...reviewer, "content-type": "application/json" },
      payload: { decision: "APPROVED" },
    });
    assert.equal(secondDecision.statusCode, 404);
    const approvedName = await admin.query("SELECT legal_name FROM app.main_agents WHERE id = $1", [kenya]);
    assert.equal(approvedName.rows[0].legal_name, "Approved Kenya Ltd");

    const renamed = await app.inject({
      method: "PUT",
      url: `/main-agents/${kenya}/legal-setup`,
      headers: { ...kenyaAdmin, "content-type": "application/json" },
      payload: { ...profile, legalName: "Pending Draft Name" },
    });
    assert.equal(renamed.statusCode, 200, renamed.body);
    assert.equal(renamed.json().displayStatus, "Draft");
    assert.equal(renamed.json().receiptName, "Approved Kenya Ltd");
    const stillApproved = await admin.query("SELECT legal_name FROM app.main_agents WHERE id = $1", [kenya]);
    assert.equal(stillApproved.rows[0].legal_name, "Approved Kenya Ltd");

    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $2, 'sender-1', 'Amina', 'Noor'),
         ($3, $2, 'receiver-1', 'Bashir', 'Noor')`,
      [sender, kenya, receiver],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
         sender_given_name, sender_family_name, receiver_given_name, receiver_family_name, actor_user_id
       ) VALUES
         ($1, $2, 'TRF-HIST-1', $3, $4, 1000, 0, 1000, 'USD', 'PAYOUT_PENDING', 'Amina', 'Noor', 'Bashir', 'Noor', $5),
         ($6, $2, 'TRF-FRESH-1', $3, $4, 1000, 0, 1000, 'USD', 'DRAFT', 'Amina', 'Noor', 'Bashir', 'Noor', $5)`,
      [historical, kenya, sender, receiver, operatorUser, fresh],
    );
    await admin.query(
      `INSERT INTO app.remittance_agent_participations (
         main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
       ) VALUES ($1, $2, $3, $4, 'SEND', CURRENT_TIMESTAMP)`,
      [kenya, fresh, operatorMembership, desk],
    );
    const receipt = await app.inject({
      method: "GET",
      url: `/transfers/${fresh}?membershipId=${operatorMembership}`,
      headers: operator,
    });
    assert.equal(receipt.statusCode, 200, receipt.body);
    assert.equal(receipt.json().businessName, "Approved Kenya Ltd");
    assert.equal(receipt.body.includes("Pending Draft Name"), false);

    await admin.query("UPDATE app.organization_registrations SET expires_on = CURRENT_DATE - 1 WHERE identifier = 'KE-BN-100'");
    const expired = await app.inject({ method: "GET", url: `/main-agents/${kenya}/legal-setup`, headers: reviewer });
    assert.equal(expired.statusCode, 200, expired.body);
    assert.equal(expired.json().status, "DRAFT");
    const storedCase = await admin.query("SELECT status, approved_legal_name FROM app.agent_legal_cases WHERE main_agent_id = $1 AND sub_agent_id IS NULL", [kenya]);
    assert.equal(storedCase.rows[0].approved_legal_name, "Approved Kenya Ltd");
    await admin.query("UPDATE app.agent_legal_cases SET status = 'APPROVED' WHERE main_agent_id = $1 AND sub_agent_id IS NULL", [kenya]);
    const expiredView = await app.inject({ method: "GET", url: `/main-agents/${kenya}/legal-setup`, headers: reviewer });
    assert.equal(expiredView.json().displayStatus, "Expired");
    assert.equal(expiredView.json().status, "APPROVED");
    await assert.rejects(
      admin.query("UPDATE app.remittances SET status = 'PAYOUT_PENDING' WHERE id = $1", [fresh]),
      /agent_permit_expired/,
    );
    const unchanged = await admin.query("SELECT status FROM app.remittances WHERE id = $1", [fresh]);
    assert.equal(unchanged.rows[0].status, "DRAFT");
    const history = await admin.query("SELECT status FROM app.remittances WHERE id = $1", [historical]);
    assert.equal(history.rows[0].status, "PAYOUT_PENDING");

    const tanzaniaSaved = await app.inject({
      method: "PUT",
      url: `/main-agents/${tanzania}/legal-setup`,
      headers: { ...approver, "content-type": "application/json" },
      payload: { ...profile, legalName: "Tanzania Exchange Ltd", email: "tanzania@example.com", countryCode: "TZ" },
    });
    assert.equal(tanzaniaSaved.statusCode, 200, tanzaniaSaved.body);
    assert.equal(tanzaniaSaved.json().checklist.noDocumentsRequired, true);
    assert.equal(tanzaniaSaved.json().checklist.items.some((item: { kind: string }) => item.kind === "DOCUMENT"), false);
    const tanzaniaSubmitted = await app.inject({ method: "POST", url: `/main-agents/${tanzania}/legal-setup/submission`, headers: approver });
    assert.equal(tanzaniaSubmitted.statusCode, 200, tanzaniaSubmitted.body);
    const tanzaniaApproved = await app.inject({
      method: "POST",
      url: `/main-agents/${tanzania}/legal-setup/decision`,
      headers: { ...maker, "content-type": "application/json" },
      payload: { decision: "APPROVED" },
    });
    assert.equal(tanzaniaApproved.statusCode, 200, tanzaniaApproved.body);
    const files = await admin.query("SELECT COUNT(*)::int AS n FROM app.agent_documents WHERE main_agent_id = $1", [tanzania]);
    assert.equal(files.rows[0].n, 0);
    const placeholder = await app.inject({
      method: "POST",
      url: `/main-agents/${tanzania}/agent-documents`,
      headers: { ...maker, "content-type": "application/json" },
      payload: { documentCode: "CERTIFICATE", fileName: "placeholder.pdf", contentType: "application/pdf", byteSize: pdf.length },
    });
    assert.equal(placeholder.statusCode, 400);
    assert.equal(placeholder.json().error, "not_applicable");
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
