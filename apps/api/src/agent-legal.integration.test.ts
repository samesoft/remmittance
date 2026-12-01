import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "agent-legal-secret";

const incomplete = "e6111111-1111-4111-8111-111111111001";
const kenya = "e6111111-1111-4111-8111-111111111010";
const uganda = "e6111111-1111-4111-8111-111111111020";
const branch = "e6111111-1111-4111-8111-111111111011";
const separate = "e6111111-1111-4111-8111-111111111012";
const makerUser = "e6111111-1111-4111-8111-111111111101";
const makerAuth = "e6111111-1111-4111-8111-111111111102";
const approverUser = "e6111111-1111-4111-8111-111111111103";
const approverAuth = "e6111111-1111-4111-8111-111111111104";
const operatorUser = "e6111111-1111-4111-8111-111111111201";
const operatorAuth = "e6111111-1111-4111-8111-111111111202";

type Preview = {
  outcome: string;
  noDocumentsRequired: boolean;
  items: Array<{ kind: string; code: string; requirement: string }>;
};

type Version = { id: string; status: string; preview: Preview };
type Profile = { legalSetupStatus: string; legalRelationship: string | null; parentLegalName: string | null; registrations: Array<{ id: string; identifier: string; documents: unknown[] }> };
type Registration = { id: string; identifier: string; documents: unknown[] };

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

function requirement(title: string, country: string, region: string | null, basis: string, entity: string, relationship: string | null, noDocuments: boolean, items: Preview["items"]) {
  return {
    title,
    jurisdictionCountry: country,
    jurisdictionRegion: region,
    jurisdictionBasis: basis,
    entityType: entity,
    legalRelationship: relationship,
    noDocumentsRequired: noDocuments,
    demonstration: true,
    items,
  };
}

test("agent legal profiles keep parent identity and use fictional jurisdiction rules", { skip }, async () => {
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
    agentLegal: database.agentLegal,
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
      `INSERT INTO app.main_agents (id, code, name, status) VALUES
         ($1, 'old-desk', 'Old Desk', 'ACTIVE'),
         ($2, 'kenya-agent', 'Kenya Agent', 'ACTIVE'),
         ($3, 'uganda-agent', 'Uganda Agent', 'ACTIVE')`,
      [incomplete, kenya, uganda],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status) VALUES
         ($1, $2, 'westlands', 'Westlands Outlet', 'ACTIVE'),
         ($3, $2, 'separate-co', 'Separate Co', 'ACTIVE')`,
      [branch, kenya, separate],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Policy maker'),
         ($3, $4, 'Policy approver'),
         ($5, $6, 'Desk operator')`,
      [makerUser, makerAuth, approverUser, approverAuth, operatorUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    const maker = { authorization: `Bearer ${await sign(makerAuth)}` };
    const approver = { authorization: `Bearer ${await sign(approverAuth)}` };
    const operator = { authorization: `Bearer ${await sign(operatorAuth)}` };

    const oldProfile = await app.inject({ method: "GET", url: `/main-agents/${incomplete}/legal-profile`, headers: maker });
    assert.equal(oldProfile.statusCode, 200);
    assert.equal(oldProfile.json().legalSetupStatus, "SETUP_REQUIRED");
    assert.equal(oldProfile.json().registrations.length, 0);
    const copied = await admin.query(
      "SELECT COUNT(*)::int AS n FROM app.organization_registrations WHERE identifier = 'PLATFORM-REG-1'",
    );
    assert.equal(copied.rows[0].n, 0);

    const profileBody = {
      legalName: "Kenya Exchange Ltd",
      tradingName: "Kenya Exchange",
      email: "kenya@example.com",
      phone: "+254700000001",
      addressLine1: "10 Kimathi Street",
      locality: "Nairobi",
      region: "Nairobi",
      countryCode: "KE",
    };
    const kenyaSaved = await app.inject({
      method: "PUT",
      url: `/main-agents/${kenya}/legal-profile`,
      headers: { ...maker, "content-type": "application/json" },
      payload: profileBody,
    });
    assert.equal(kenyaSaved.statusCode, 200, kenyaSaved.body);
    assert.equal(kenyaSaved.json().legalSetupStatus, "COMPLETE");
    await app.inject({
      method: "PUT",
      url: `/main-agents/${uganda}/legal-profile`,
      headers: { ...maker, "content-type": "application/json" },
      payload: { ...profileBody, legalName: "Uganda Exchange Ltd", email: "uganda@example.com", phone: "+256700000001", addressLine1: "4 Kampala Road", locality: "Kampala", region: null, countryCode: "UG" },
    });

    async function publishRule(body: ReturnType<typeof requirement>): Promise<Version> {
      const draft = await app.inject({
        method: "POST",
        url: "/agent-requirements",
        headers: { ...maker, "content-type": "application/json" },
        payload: body,
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const version = draft.json() as Version;
      assert.equal(version.preview.outcome, "ready");
      const denied = await app.inject({ method: "POST", url: `/agent-requirements/${version.id}/publication`, headers: maker });
      assert.equal(denied.statusCode, 403);
      const operatorDenied = await app.inject({ method: "POST", url: `/agent-requirements/${version.id}/publication`, headers: operator });
      assert.equal(operatorDenied.statusCode, 403);
      const published = await app.inject({ method: "POST", url: `/agent-requirements/${version.id}/publication`, headers: approver });
      assert.equal(published.statusCode, 200, published.body);
      assert.equal(published.json().status, "PUBLISHED");
      return published.json() as Version;
    }

    const before = await app.inject({
      method: "GET",
      url: "/agent-requirements/effective?country=KE&basis=BUSINESS_REGISTRATION&entity=MAIN_AGENT",
      headers: maker,
    });
    assert.equal(before.json().outcome, "configuration_needed");

    const kenyaRule = await publishRule(requirement(
      "Kenya main agent demonstration",
      "KE",
      null,
      "BUSINESS_REGISTRATION",
      "MAIN_AGENT",
      null,
      false,
      [
        { kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" },
        { kind: "DOCUMENT", code: "CERTIFICATE", requirement: "REQUIRED" },
      ],
    ));
    assert.equal(kenyaRule.preview.items.find((item) => item.code === "CERTIFICATE")?.requirement, "REQUIRED");

    await publishRule(requirement(
      "Kenya Nairobi demonstration",
      "KE",
      "Nairobi",
      "BUSINESS_REGISTRATION",
      "MAIN_AGENT",
      null,
      false,
      [
        { kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" },
        { kind: "DOCUMENT", code: "CERTIFICATE", requirement: "OPTIONAL" },
      ],
    ));
    const nairobi = await app.inject({
      method: "GET",
      url: "/agent-requirements/effective?country=KE&region=Nairobi&basis=BUSINESS_REGISTRATION&entity=MAIN_AGENT",
      headers: maker,
    });
    assert.equal(nairobi.json().items.find((item: { code: string }) => item.code === "CERTIFICATE").requirement, "OPTIONAL");
    const kenyaCountry = await app.inject({
      method: "GET",
      url: "/agent-requirements/effective?country=KE&basis=BUSINESS_REGISTRATION&entity=MAIN_AGENT",
      headers: maker,
    });
    assert.equal(kenyaCountry.json().items.find((item: { code: string }) => item.code === "CERTIFICATE").requirement, "REQUIRED");

    await publishRule(requirement(
      "Uganda main agent demonstration",
      "UG",
      null,
      "BUSINESS_REGISTRATION",
      "MAIN_AGENT",
      null,
      false,
      [
        { kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" },
        { kind: "DOCUMENT", code: "CERTIFICATE", requirement: "OPTIONAL" },
      ],
    ));
    await publishRule(requirement(
      "Tanzania no documents demonstration",
      "TZ",
      null,
      "BUSINESS_REGISTRATION",
      "MAIN_AGENT",
      null,
      true,
      [{ kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "NOT_APPLICABLE" }],
    ));
    const tanzania = await app.inject({
      method: "GET",
      url: "/agent-requirements/effective?country=TZ&basis=BUSINESS_REGISTRATION&entity=MAIN_AGENT",
      headers: maker,
    });
    assert.equal(tanzania.json().outcome, "ready");
    assert.equal(tanzania.json().noDocumentsRequired, true);
    const missing = await app.inject({
      method: "GET",
      url: "/agent-requirements/effective?country=RW&basis=BUSINESS_REGISTRATION&entity=MAIN_AGENT",
      headers: maker,
    });
    assert.equal(missing.json().outcome, "configuration_needed");

    const kenyaRegistration = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/registrations`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        registrationType: "BUSINESS_REGISTRATION",
        issuingAuthority: "Kenya demonstration registrar",
        jurisdictionCountry: "KE",
        jurisdictionRegion: "Nairobi",
        identifier: "KE-BN-100",
      },
    });
    assert.equal(kenyaRegistration.statusCode, 200, kenyaRegistration.body);
    const kenyaRecord = kenyaRegistration.json() as Registration;
    const evidence = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/registrations/${kenyaRecord.id}/documents`,
      headers: { ...maker, "content-type": "application/json" },
      payload: { documentCode: "CERTIFICATE", fileName: "kenya-certificate.pdf" },
    });
    assert.equal(evidence.statusCode, 200, evidence.body);
    assert.equal(evidence.json().documents.length, 1);

    const ugandaRegistration = await app.inject({
      method: "POST",
      url: `/main-agents/${uganda}/registrations`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        registrationType: "BUSINESS_REGISTRATION",
        issuingAuthority: "Uganda demonstration registrar",
        jurisdictionCountry: "UG",
        identifier: "UG-BN-200",
      },
    });
    assert.equal(ugandaRegistration.statusCode, 200, ugandaRegistration.body);
    assert.equal(ugandaRegistration.json().documents.length, 0);

    await publishRule(requirement(
      "Kenya branch permit demonstration",
      "KE",
      "Nairobi",
      "OUTLET_OPERATION",
      "SUB_AGENT",
      "BRANCH_OF_MAIN_AGENT",
      false,
      [
        { kind: "REGISTRATION", code: "LOCAL_PERMIT", requirement: "REQUIRED" },
        { kind: "DOCUMENT", code: "PERMIT_COPY", requirement: "OPTIONAL" },
      ],
    ));
    const branchProfile = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branch}/legal-profile`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        outletName: "Westlands Outlet",
        legalRelationship: "BRANCH_OF_MAIN_AGENT",
        addressLine1: "20 Waiyaki Way",
        locality: "Nairobi",
        region: "Nairobi",
        countryCode: "KE",
      },
    });
    assert.equal(branchProfile.statusCode, 200, branchProfile.body);
    const branchBody = branchProfile.json() as Profile;
    assert.equal(branchBody.legalSetupStatus, "COMPLETE");
    assert.equal(branchBody.parentLegalName, "Kenya Exchange Ltd");
    assert.equal(branchBody.legalRelationship, "BRANCH_OF_MAIN_AGENT");
    const permit = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/registrations`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        subAgentId: branch,
        registrationType: "LOCAL_PERMIT",
        issuingAuthority: "Nairobi demonstration county",
        jurisdictionCountry: "KE",
        jurisdictionRegion: "Nairobi",
        identifier: "NRB-PERMIT-9",
      },
    });
    assert.equal(permit.statusCode, 200, permit.body);
    const duplicated = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/registrations`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        subAgentId: branch,
        registrationType: "LOCAL_PERMIT",
        issuingAuthority: "Nairobi demonstration county",
        jurisdictionCountry: "KE",
        jurisdictionRegion: "Nairobi",
        identifier: "KE-BN-100",
      },
    });
    assert.equal(duplicated.statusCode, 409);
    assert.equal(duplicated.json().error, "parent_registration_duplicated");

    await publishRule(requirement(
      "Kenya separate sub-agent demonstration",
      "KE",
      "Nairobi",
      "BUSINESS_REGISTRATION",
      "SUB_AGENT",
      "SEPARATELY_REGISTERED_SUB_AGENT",
      false,
      [{ kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" }],
    ));
    const separateProfile = await app.inject({
      method: "PUT",
      url: `/sub-agents/${separate}/legal-profile`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        outletName: "Separate Co",
        legalRelationship: "SEPARATELY_REGISTERED_SUB_AGENT",
        legalName: "Separate Co Ltd",
        email: "separate@example.com",
        phone: "+254700000009",
        addressLine1: "8 Moi Avenue",
        locality: "Nairobi",
        region: "Nairobi",
        countryCode: "KE",
      },
    });
    assert.equal(separateProfile.statusCode, 200, separateProfile.body);
    assert.equal(separateProfile.json().legalSetupStatus, "COMPLETE");
    assert.equal(separateProfile.json().parentLegalName, null);
    const ownRegistration = await app.inject({
      method: "POST",
      url: `/main-agents/${kenya}/registrations`,
      headers: { ...maker, "content-type": "application/json" },
      payload: {
        subAgentId: separate,
        registrationType: "BUSINESS_REGISTRATION",
        issuingAuthority: "Kenya demonstration registrar",
        jurisdictionCountry: "KE",
        jurisdictionRegion: "Nairobi",
        identifier: "KE-SUB-300",
      },
    });
    assert.equal(ownRegistration.statusCode, 200, ownRegistration.body);
    const stillUncopied = await admin.query(
      "SELECT COUNT(*)::int AS n FROM app.organization_registrations WHERE identifier = 'PLATFORM-REG-1'",
    );
    assert.equal(stillUncopied.rows[0].n, 0);
    const parentNumbers = await admin.query(
      "SELECT COUNT(*)::int AS n FROM app.organization_registrations WHERE sub_agent_id = $1 AND identifier = 'KE-BN-100'",
      [branch],
    );
    assert.equal(parentNumbers.rows[0].n, 0);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
