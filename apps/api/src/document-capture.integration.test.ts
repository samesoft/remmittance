import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createFakeExtractionProvider } from "./extraction";
import { buildApp } from "./server";
import { createPrivateMemoryStorage } from "./storage";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secretKey = "document-capture-secret";
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const tenant = "f6111111-1111-4111-8111-111111111010";
const branch = "f6111111-1111-4111-8111-111111111011";
const makerUser = "f6111111-1111-4111-8111-111111111101";
const makerAuth = "f6111111-1111-4111-8111-111111111102";
const approverUser = "f6111111-1111-4111-8111-111111111103";
const approverAuth = "f6111111-1111-4111-8111-111111111104";
const operatorUser = "f6111111-1111-4111-8111-111111111201";
const operatorAuth = "f6111111-1111-4111-8111-111111111202";
const operatorMembership = "f6111111-1111-4111-8111-111111111203";
const otherUser = "f6111111-1111-4111-8111-111111111204";
const otherAuth = "f6111111-1111-4111-8111-111111111205";
const otherMembership = "f6111111-1111-4111-8111-111111111206";
const verifiedCustomer = "f6111111-1111-4111-8111-111111111301";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secretKey));
}

test("document fixtures do not create a confirmed customer until names are confirmed", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  let scans = 0;
  const app = buildApp({
    checkDatabase: () => database.check(),
    logger: { stream, level: "info" },
    authenticate: createRequestAuthenticator({
      secret: secretKey,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    customerForms: database.customerForms,
    intakeLinks: database.intakeLinks,
    documentCapture: database.documentCapture,
    extraction: createFakeExtractionProvider(),
    storage: createPrivateMemoryStorage(),
    intakeReview: database.intakeReview,
    scanner: { async scan() { scans += 1; return scans === 1 ? "unavailable" : "clean"; } },
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'capture-demo', 'Capture Demo', 'Capture Demo LLC', 'ACTIVE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status)
       VALUES ($1, $2, 'central', 'Central', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Capture maker'), ($3, $4, 'Capture approver'),
         ($5, $6, 'Capture operator'), ($7, $8, 'Other operator')`,
      [makerUser, makerAuth, approverUser, approverAuth, operatorUser, operatorAuth, otherUser, otherAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role, access_status) VALUES
         ($1, $3, $4, $5, 'OPERATOR', 'ACTIVE'),
         ($2, $3, $4, $6, 'OPERATOR', 'ACTIVE')`,
      [operatorMembership, otherMembership, tenant, branch, operatorUser, otherUser],
    );
    await admin.query(
      `INSERT INTO app.customers (
         id, main_agent_id, customer_reference, given_name, family_name, date_of_birth, nationality, residence_country
       ) VALUES ($1, $2, 'CUS-VERIFIED', 'Verified', 'Person', DATE '1980-01-01', 'KE', 'US')`,
      [verifiedCustomer, tenant],
    );

    const maker = await sign(makerAuth);
    const approver = await sign(approverAuth);
    const operator = await sign(operatorAuth);
    const other = await sign(otherAuth);
    const headers = { authorization: `Bearer ${operator}`, "x-membership-id": operatorMembership };
    const demos = await app.inject({
      method: "POST",
      url: "/customer-forms/demonstrations",
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(demos.statusCode, 200);
    const usa = (demos.json() as Array<{ id: string; formKey: string; fields: unknown[] }>).find((form) => form.formKey === "demo-usa-sender");
    assert.ok(usa);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${usa.id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);
    const gb = await app.inject({
      method: "POST",
      url: "/customer-forms",
      headers: { authorization: `Bearer ${maker}` },
      payload: {
        title: "GB both sides",
        scopeCountry: "GB",
        scopeRegion: null,
        intakeRole: "SENDER",
        fields: usa.fields,
        documents: [{ documentType: "NATIONAL_ID", requirement: "REQUIRED", sides: "FRONT_AND_BACK" }],
      },
    });
    assert.equal(gb.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${gb.json().id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);

    async function openIntake(country: string): Promise<string> {
      await admin.query(`UPDATE app.sub_agents SET country_code = $1 WHERE id = $2`, [country, branch]);
      const opened = await app.inject({
        method: "POST",
        url: "/customer-intakes",
        headers,
        payload: { residenceCountry: country, intakeRole: "SENDER" },
      });
      assert.equal(opened.statusCode, 200);
      return opened.json().id as string;
    }

    async function upload(intakeId: string, fixture: string, documentType = "PASSPORT", side = "FRONT") {
      const opened = await app.inject({
        method: "POST",
        url: `/customer-intakes/${intakeId}/captures`,
        headers,
        payload: { documentType, side, contentType: "image/jpeg", byteSize: jpeg.length },
      });
      assert.equal(opened.statusCode, 200);
      assert.equal(JSON.stringify(opened.json()).includes("objectKey"), false);
      return app.inject({
        method: "PUT",
        url: `/customer-intakes/${intakeId}/captures/${opened.json().captureId}`,
        headers: { ...headers, "content-type": "image/jpeg", "x-document-fixture": fixture },
        payload: jpeg,
      });
    }

    async function customersNamed(givenName: string): Promise<number> {
      const count = await admin.query(`SELECT count(*)::int AS count FROM app.customers WHERE given_name = $1`, [givenName]);
      return count.rows[0]?.count ?? 0;
    }

    const multiword = await openIntake("US");
    const firstTry = await upload(multiword, "multiword-given");
    assert.equal(firstTry.statusCode, 200);
    assert.equal(firstTry.json().slots[0].quality, "PENDING");
    assert.equal(firstTry.json().feedback ?? firstTry.json().slots[0].feedback, "Retry the upload.");
    const captureId = firstTry.json().slots[0].captureId as string;
    const extracted = await app.inject({
      method: "PUT",
      url: `/customer-intakes/${multiword}/captures/${captureId}`,
      headers: { ...headers, "content-type": "image/jpeg", "x-document-fixture": "multiword-given" },
      payload: jpeg,
    });
    assert.equal(extracted.statusCode, 200);
    const given = (extracted.json().suggestions as Array<{ fieldKey: string; value: string | null; confidence: string }>)
      .find((field) => field.fieldKey === "given_names");
    assert.equal(given?.value, "Ana Lucía");
    assert.equal(given?.confidence, "high");
    assert.equal((extracted.json().suggestions as Array<{ fieldKey: string }>).some((field) => field.fieldKey === "employer_name"), false);
    assert.equal(await customersNamed("Ana Lucía"), 0);
    const silent = await app.inject({
      method: "POST",
      url: `/customer-intakes/${multiword}/submission`,
      headers,
      payload: { firstName: "Ana Lucía", lastName: "Mwangi", answers: { employment_status: "unemployed" } },
    });
    assert.equal(silent.statusCode, 400);
    assert.equal(silent.json().error, "name_confirmation_required");
    assert.equal(await customersNamed("Ana Lucía"), 0);
    const confirmed = await app.inject({
      method: "POST",
      url: `/customer-intakes/${multiword}/submission`,
      headers,
      payload: { firstName: "Ana Lucía", lastName: "Mwangi", confirmNames: true, answers: { employment_status: "unemployed" } },
    });
    assert.equal(confirmed.statusCode, 200);
    assert.equal(await customersNamed("Ana Lucía"), 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${multiword}/approval`,
      headers,
    })).statusCode, 200);
    assert.equal(await customersNamed("Ana Lucía"), 1);
    const nationality = await admin.query(`SELECT nationality, residence_country, date_of_birth::text AS date_of_birth FROM app.customers WHERE given_name = 'Ana Lucía'`);
    assert.equal(nationality.rows[0]?.nationality, null);
    assert.equal(nationality.rows[0]?.residence_country.trim(), "US");
    assert.equal(nationality.rows[0]?.date_of_birth, null);

    const accented = await openIntake("US");
    const accentedUpload = await upload(accented, "accented-name");
    assert.equal(accentedUpload.statusCode, 200);
    assert.equal(await customersNamed("José"), 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${accented}/submission`,
      headers,
      payload: { firstName: "José", lastName: "Álvarez López", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 200);
    assert.equal(await customersNamed("José"), 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${accented}/approval`,
      headers,
    })).statusCode, 200);
    const accentedCustomer = await admin.query(`SELECT family_name FROM app.customers WHERE given_name = 'José'`);
    assert.equal(accentedCustomer.rows[0]?.family_name, "Álvarez López");
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${accented}/submission`,
      headers,
      payload: { firstName: "José", lastName: "Álvarez López", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 409);
    assert.equal(await customersNamed("José"), 1);

    const unclear = await openIntake("US");
    const unclearUpload = await upload(unclear, "unclear-surname");
    const surname = (unclearUpload.json().suggestions as Array<{ fieldKey: string; value: string | null; confidence: string }>)
      .find((field) => field.fieldKey === "surname");
    assert.equal(surname?.value, null);
    assert.equal(surname?.confidence, "low");
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${unclear}/submission`,
      headers,
      payload: { firstName: "Amina", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 400);
    assert.equal(await customersNamed("Amina"), 0);

    const ambiguous = await openIntake("US");
    const ambiguousUpload = await upload(ambiguous, "ambiguous-date");
    const date = (ambiguousUpload.json().suggestions as Array<{ fieldKey: string; value: string | null; confidence: string }>)
      .find((field) => field.fieldKey === "date_of_birth");
    assert.equal(date?.value, null);
    assert.equal(date?.confidence, "ambiguous");
    const storedDate = await admin.query(`SELECT count(*)::int AS count FROM app.intake_extraction_fields WHERE suggested_value LIKE '%04/05%' OR suggested_value IN ('1990-04-05', '1990-05-04')`);
    assert.equal(storedDate.rows[0]?.count, 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${ambiguous}/submission`,
      headers,
      payload: { firstName: "Samir", lastName: "Hassan", answers: { employment_status: "unemployed" } },
    })).statusCode, 400);
    assert.equal(await customersNamed("Samir"), 0);

    const failed = await openIntake("US");
    const failedUpload = await upload(failed, "ocr-failure");
    assert.equal(failedUpload.json().suggestions.length, 0);
    assert.equal(failedUpload.json().slots[0].quality, "FAILED");
    const manual = await app.inject({
      method: "POST",
      url: `/customer-intakes/${failed}/submission`,
      headers,
      payload: { firstName: "Nadia", lastName: "Okello", confirmNames: true, answers: { employment_status: "unemployed" } },
    });
    assert.equal(manual.statusCode, 200);
    const reviewFlag = await admin.query(`SELECT needs_operator_review FROM app.customer_intake_sessions WHERE id = $1`, [failed]);
    assert.equal(reviewFlag.rows[0]?.needs_operator_review, true);
    const documents = await admin.query(`SELECT count(*)::int AS count FROM app.customer_documents d JOIN app.customers c ON c.id = d.customer_id WHERE c.given_name = 'Nadia'`);
    assert.equal(documents.rows[0]?.count, 0);
    assert.equal(await customersNamed("Nadia"), 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${failed}/approval`,
      headers,
    })).statusCode, 200);
    assert.equal(await customersNamed("Nadia"), 1);
    const documentsAfterApproval = await admin.query(`SELECT count(*)::int AS count FROM app.customer_documents d JOIN app.customers c ON c.id = d.customer_id WHERE c.given_name = 'Nadia'`);
    assert.equal(documentsAfterApproval.rows[0]?.count, 0);

    const blurry = await openIntake("US");
    const blurryUpload = await upload(blurry, "blurry");
    assert.equal(blurryUpload.json().slots[0].feedback, "image blurry");
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${blurry}/submission`,
      headers,
      payload: { firstName: "Blur", lastName: "Photo", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).json().feedback, "image blurry");
    assert.equal(await customersNamed("Blur"), 0);

    const unsupported = await openIntake("US");
    const unsupportedUpload = await upload(unsupported, "unsupported-layout");
    assert.equal(unsupportedUpload.json().slots[0].quality, "UNSUPPORTED");
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${unsupported}/submission`,
      headers,
      payload: { firstName: "Manual", lastName: "Entry", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 200);
    assert.equal(await customersNamed("Manual"), 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${unsupported}/approval`,
      headers,
    })).statusCode, 200);
    assert.equal(await customersNamed("Manual"), 1);

    const bothSides = await openIntake("GB");
    const front = await upload(bothSides, "multiword-given", "NATIONAL_ID", "FRONT");
    assert.equal(front.json().slots.some((slot: { feedback: string | null }) => slot.feedback === "back of document missing"), true);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${bothSides}/submission`,
      headers,
      payload: { firstName: "Front", lastName: "Only", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).json().feedback, "back of document missing");
    assert.equal(await customersNamed("Front"), 0);

    assert.equal((await app.inject({
      method: "GET",
      url: `/customer-intakes/${multiword}/review`,
      headers: { authorization: `Bearer ${other}`, "x-membership-id": otherMembership },
    })).statusCode, 404);

    const verified = await admin.query(
      `SELECT given_name, family_name, date_of_birth::text AS date_of_birth, nationality FROM app.customers WHERE id = $1`,
      [verifiedCustomer],
    );
    assert.equal(verified.rows[0]?.given_name, "Verified");
    assert.equal(verified.rows[0]?.family_name, "Person");
    assert.equal(verified.rows[0]?.date_of_birth, "1980-01-01");
    assert.equal(verified.rows[0]?.nationality.trim(), "KE");
    const log = lines.join("");
    assert.equal(log.includes("Ana Lucía"), false);
    assert.equal(log.includes("José"), false);
    assert.equal(log.includes("Álvarez"), false);
    assert.equal(log.includes("04/05/1990"), false);
    assert.equal(log.includes("ZX998877"), false);
    assert.equal(log.includes("Northwind"), false);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
