import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "customer-form-secret";

const tenant = "d5111111-1111-4111-8111-111111111010";
const branch = "d5111111-1111-4111-8111-111111111011";
const makerUser = "d5111111-1111-4111-8111-111111111101";
const makerAuth = "d5111111-1111-4111-8111-111111111102";
const approverUser = "d5111111-1111-4111-8111-111111111103";
const approverAuth = "d5111111-1111-4111-8111-111111111104";
const operatorUser = "d5111111-1111-4111-8111-111111111201";
const operatorAuth = "d5111111-1111-4111-8111-111111111202";
const operatorMembership = "d5111111-1111-4111-8111-111111111203";
const documentId = "d5111111-1111-4111-8111-111111111301";

type Field = {
  fieldKey: string;
  label: string;
  requirement: string;
  conditionField: string | null;
  conditionEquals: string | null;
  effectiveRequirement: string;
};

type FormBody = {
  id: string;
  formKey: string;
  versionNumber: number;
  status: string;
  fields: Field[];
  documents: Array<{ documentType: string; requirement: string }>;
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

test("customer form setup pins a version and enforces required fields", { skip }, async () => {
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
    customerForms: database.customerForms,
    intakeReview: database.intakeReview,
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'form-demo', 'Form Demo', 'Form Demo LLC', 'ACTIVE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status)
       VALUES ($1, $2, 'central', 'Central', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Form maker'),
         ($3, $4, 'Form approver'),
         ($5, $6, 'Form operator')`,
      [makerUser, makerAuth, approverUser, approverAuth, operatorUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES
         ($1, 'PLATFORM_ADMIN'),
         ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role, access_status)
       VALUES ($1, $2, $3, $4, 'OPERATOR', 'ACTIVE')`,
      [operatorMembership, tenant, branch, operatorUser],
    );
    const maker = await sign(makerAuth);
    const approver = await sign(approverAuth);
    const operator = await sign(operatorAuth);
    const operatorHeaders = { authorization: `Bearer ${operator}`, "x-membership-id": operatorMembership };

    const blocked = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "US", intakeRole: "SENDER" },
    });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error, "no_approved_form");
    assert.match(blocked.json().explanation, /published sender form/);
    assert.equal(JSON.stringify(blocked.json()).includes("US"), false);

    const demos = await app.inject({
      method: "POST",
      url: "/customer-forms/demonstrations",
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(demos.statusCode, 200);
    const demoRows = demos.json() as FormBody[];
    const usa = demoRows.find((form) => form.formKey === "demo-usa-sender");
    const kenya = demoRows.find((form) => form.formKey === "demo-kenya-sender");
    assert.ok(usa);
    assert.ok(kenya);

    const usaEmployed = await app.inject({
      method: "GET",
      url: `/customer-forms/${usa.id}?employmentStatus=employed`,
      headers: { authorization: `Bearer ${maker}` },
    });
    const usaIdle = await app.inject({
      method: "GET",
      url: `/customer-forms/${usa.id}?employmentStatus=unemployed`,
      headers: { authorization: `Bearer ${maker}` },
    });
    const kenyaEmployed = await app.inject({
      method: "GET",
      url: `/customer-forms/${kenya.id}?employmentStatus=employed`,
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(field(usaEmployed.json(), "employer_name")?.effectiveRequirement, "required");
    assert.equal(field(usaIdle.json(), "employer_name")?.effectiveRequirement, "hidden");
    assert.equal(field(kenyaEmployed.json(), "employer_name")?.effectiveRequirement, "hidden");
    assert.equal(field(usaEmployed.json(), "first_name")?.requirement, "REQUIRED");
    assert.equal(field(usaEmployed.json(), "middle_name")?.requirement, "OPTIONAL");

    const makerPublish = await app.inject({
      method: "POST",
      url: `/customer-forms/${usa.id}/publication`,
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(makerPublish.statusCode, 403);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${usa.id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${kenya.id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);

    await admin.query(`UPDATE app.sub_agents SET country_code = 'US' WHERE id = $1`, [branch]);
    const opened = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "KE", intakeRole: "RECEIVER" },
    });
    assert.equal(opened.statusCode, 200);
    const intake = opened.json() as { id: string; formVersionId: string; versionNumber: number };
    assert.equal(intake.formVersionId, usa.id);
    assert.equal(intake.versionNumber, 1);

    const draft = await app.inject({
      method: "PUT",
      url: `/customer-intakes/${intake.id}`,
      headers: operatorHeaders,
      payload: { firstName: "José", answers: { employment_status: "employed" } },
    });
    assert.equal(draft.statusCode, 200);
    assert.equal(draft.json().lastName, null);

    const missingEmployer = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intake.id}/submission`,
      headers: operatorHeaders,
      payload: { firstName: "José", lastName: "Álvarez López", answers: { employment_status: "employed" } },
    });
    assert.equal(missingEmployer.statusCode, 400);
    assert.equal(missingEmployer.json().field, "employer_name");

    const revision = await app.inject({
      method: "POST",
      url: `/customer-forms/${usa.id}/revision`,
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(revision.statusCode, 200);
    const revised = revision.json() as FormBody;
    assert.equal(revised.versionNumber, 2);
    const hiddenEmployer = revised.fields.map((item) => ({
      fieldKey: item.fieldKey,
      label: item.label,
      requirement: item.fieldKey === "employer_name" ? "HIDDEN" : item.requirement,
      conditionField: item.fieldKey === "employer_name" ? null : item.conditionField,
      conditionEquals: item.fieldKey === "employer_name" ? null : item.conditionEquals,
    }));
    const savedRevision = await app.inject({
      method: "PUT",
      url: `/customer-forms/${revised.id}`,
      headers: { authorization: `Bearer ${maker}` },
      payload: { fields: hiddenEmployer, documents: revised.documents },
    });
    assert.equal(savedRevision.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${revised.id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);

    const pinned = await app.inject({
      method: "GET",
      url: `/customer-intakes/${intake.id}`,
      headers: operatorHeaders,
    });
    assert.equal(pinned.statusCode, 200);
    assert.equal(pinned.json().formVersionId, usa.id);
    assert.equal(field(pinned.json(), "employer_name")?.effectiveRequirement, "required");
    const stillRequired = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intake.id}/submission`,
      headers: operatorHeaders,
      payload: {
        firstName: "José",
        middleName: "María",
        lastName: "Álvarez López",
        answers: { employment_status: "employed" },
      },
    });
    assert.equal(stillRequired.statusCode, 400);
    assert.equal(stillRequired.json().field, "employer_name");

    await admin.query(`
      INSERT INTO app.country_catalog (code, name)
      SELECT 'KE', 'Kenya'
      WHERE NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE btrim(code) = 'KE')
    `);
    await admin.query(`
      INSERT INTO app.city_catalog (country_code, name, timezone)
      SELECT 'KE', 'Nairobi', 'Africa/Nairobi'
      WHERE NOT EXISTS (
        SELECT 1 FROM app.city_catalog WHERE btrim(country_code) = 'KE' AND lower(btrim(name)) = 'nairobi'
      )
    `);
    const completed = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intake.id}/submission`,
      headers: operatorHeaders,
      payload: {
        firstName: "José",
        middleName: "María",
        lastName: "Álvarez López",
        mobile: "+15551230001",
        residenceRegion: "Nairobi",
        answers: { employment_status: "employed", employer_name: "Same Soft", nationality: "KE" },
      },
    });
    assert.equal(completed.statusCode, 200);
    const customer = completed.json() as {
      customerId: string;
      formVersionId: string;
      firstName: string;
      middleName: string;
      lastName: string;
      residenceCountry: string;
      nationality: string;
      employerName: string;
    };
    assert.equal(customer.formVersionId, usa.id);
    assert.equal(customer.firstName, "José");
    assert.equal(customer.middleName, "María");
    assert.equal(customer.lastName, "Álvarez López");
    assert.equal(customer.residenceCountry, null);
    assert.equal(customer.nationality, "KE");
    assert.equal(customer.employerName, "Same Soft");
    const approved = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intake.id}/approval`,
      headers: operatorHeaders,
    });
    assert.equal(approved.statusCode, 200);
    customer.customerId = approved.json().customerId;

    const later = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "US", intakeRole: "SENDER" },
    });
    assert.equal(later.json().formVersionId, revised.id);
    const withoutEmployer = await app.inject({
      method: "POST",
      url: `/customer-intakes/${later.json().id}/submission`,
      headers: operatorHeaders,
      payload: {
        firstName: "Asha",
        lastName: "Noor",
        answers: { employment_status: "employed", employer_name: "Should not stick" },
      },
    });
    assert.equal(withoutEmployer.statusCode, 200);
    assert.equal(withoutEmployer.json().employerName, null);

    await admin.query(`UPDATE app.sub_agents SET country_code = 'KE' WHERE id = $1`, [branch]);
    const kenyaIntake = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "US", intakeRole: "SENDER" },
    });
    assert.equal(kenyaIntake.json().formVersionId, kenya.id);
    const kenyaSubmit = await app.inject({
      method: "POST",
      url: `/customer-intakes/${kenyaIntake.json().id}/submission`,
      headers: operatorHeaders,
      payload: {
        firstName: "Wanjirū",
        lastName: "Kamau",
        answers: { employer_name: "Nairobi Works" },
      },
    });
    assert.equal(kenyaSubmit.statusCode, 200);
    assert.equal(kenyaSubmit.json().firstName, "Wanjirū");
    assert.equal(kenyaSubmit.json().lastName, "Kamau");
    assert.equal(kenyaSubmit.json().employerName, null);

    const overridden = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "US", intakeRole: "RECEIVER", subAgentId: branch },
    });
    assert.equal(overridden.statusCode, 400);

    const operatorEdit = await app.inject({
      method: "PUT",
      url: `/customer-forms/${usa.id}`,
      headers: operatorHeaders,
      payload: { fields: usa.fields, documents: usa.documents },
    });
    assert.equal(operatorEdit.statusCode, 403);

    const originalRule = await admin.query(
      `SELECT requirement::text AS requirement FROM app.customer_form_fields
       WHERE form_version_id = $1 AND field_key = 'employer_name'`,
      [usa.id],
    );
    assert.equal(originalRule.rows[0]?.requirement, "CONDITIONAL");

    await admin.query(
      `INSERT INTO app.customer_documents (
         id, main_agent_id, customer_id, document_type, issuing_country, expiry_date, object_key,
         file_name, content_type, byte_size, scan_status, review_status, actor_user_id
       ) VALUES (
         $1, $2, $3, 'PASSPORT', 'KE', DATE '2030-12-31', 'abc123abc123abc123abc123abc123ab',
         'passport.pdf', 'application/pdf', 120, 'PENDING', 'UNREVIEWED', $4
       )`,
      [documentId, tenant, customer.customerId, operatorUser],
    );
    const legalName = await app.inject({
      method: "POST",
      url: `/customers/${customer.customerId}/documents/${documentId}/legal-name`,
      headers: { authorization: `Bearer ${operator}` },
      payload: { legalName: "Amina" },
    });
    assert.equal(legalName.statusCode, 200);
    assert.equal(legalName.json().singleNameReview, true);
    assert.match(legalName.json().explanation, /manual review/);
    const stored = await admin.query(
      `SELECT c.given_name, c.family_name, btrim(c.residence_country) AS residence,
              btrim(d.issuing_country) AS issuing, d.single_name_review, d.recorded_legal_name
       FROM app.customers c
       JOIN app.customer_documents d ON d.customer_id = c.id
       WHERE c.id = $1`,
      [customer.customerId],
    );
    assert.equal(stored.rows[0]?.given_name, "José");
    assert.equal(stored.rows[0]?.family_name, "Álvarez López");
    assert.equal(stored.rows[0]?.residence, "US");
    assert.equal(stored.rows[0]?.issuing, "KE");
    assert.equal(stored.rows[0]?.single_name_review, true);
    assert.equal(stored.rows[0]?.recorded_legal_name, "Amina");
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});

function field(body: { fields?: Field[] }, key: string): Field | undefined {
  return body.fields?.find((item) => item.fieldKey === key);
}
