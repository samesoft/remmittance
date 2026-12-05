import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { createFakeExtractionProvider } from "./extraction";
import { createScriptedPayoutProvider } from "./payout-provider";
import { buildApp } from "./server";
import { createPrivateMemoryStorage } from "./storage";
import { createFakeWhatsAppSender } from "./whatsapp";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secretKey = "intake-approval-secret";
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const tenant = "a7111111-1111-4111-8111-111111111010";
const branch = "a7111111-1111-4111-8111-111111111011";
const makerUser = "a7111111-1111-4111-8111-111111111101";
const makerAuth = "a7111111-1111-4111-8111-111111111102";
const approverUser = "a7111111-1111-4111-8111-111111111103";
const approverAuth = "a7111111-1111-4111-8111-111111111104";
const agentAUser = "a7111111-1111-4111-8111-111111111201";
const agentAAuth = "a7111111-1111-4111-8111-111111111202";
const agentAMembership = "a7111111-1111-4111-8111-111111111203";
const agentBUser = "a7111111-1111-4111-8111-111111111204";
const agentBAuth = "a7111111-1111-4111-8111-111111111205";
const agentBMembership = "a7111111-1111-4111-8111-111111111206";
const reviewerUser = "a7111111-1111-4111-8111-111111111207";
const reviewerAuth = "a7111111-1111-4111-8111-111111111208";
const reviewerMembership = "a7111111-1111-4111-8111-111111111209";
const grantUser = "a7111111-1111-4111-8111-111111111210";
const grantAuth = "a7111111-1111-4111-8111-111111111211";
const grantMembership = "a7111111-1111-4111-8111-111111111212";
const placeholderSender = "a7111111-1111-4111-8111-111111111301";
const placeholderReceiver = "a7111111-1111-4111-8111-111111111302";
const remittanceId = "a7111111-1111-4111-8111-111111111303";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secretKey));
}

test("intake approval creates one customer and returns that person to the originating draft", { skip }, async () => {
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
  const storage = createPrivateMemoryStorage();
  const whatsapp = createFakeWhatsAppSender();
  const app = buildApp({
    checkDatabase: () => database.check(),
    logger: { stream, level: "info" },
    authenticate: createRequestAuthenticator({
      secret: secretKey,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    customers: database.customers,
    documents: database.documents,
    transfers: database.transfers,
    payoutProvider: createScriptedPayoutProvider("unknown"),
    callbackSecret: "intake-approval-callback",
    customerForms: database.customerForms,
    intakeLinks: database.intakeLinks,
    documentCapture: database.documentCapture,
    intakeReview: database.intakeReview,
    extraction: createFakeExtractionProvider(),
    storage,
    scanner: { async scan() { return "clean"; } },
    whatsapp,
    webOrigin: "http://127.0.0.1:3000",
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'approval-demo', 'Approval Demo', 'Approval Demo LLC', 'ACTIVE')`,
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
         ($5, $6, 'Agent A'),
         ($7, $8, 'Agent B'),
         ($9, $10, 'Document reviewer'),
         ($11, $12, 'Intake reviewer')`,
      [makerUser, makerAuth, approverUser, approverAuth, agentAUser, agentAAuth, agentBUser, agentBAuth, reviewerUser, reviewerAuth, grantUser, grantAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role, access_status) VALUES
         ($1, $2, $3, $4, 'OPERATOR', 'ACTIVE'),
         ($5, $2, $3, $6, 'OPERATOR', 'ACTIVE'),
         ($7, $2, $3, $8, 'DOCUMENT_REVIEWER', 'ACTIVE'),
         ($9, $2, $3, $10, 'OPERATOR', 'ACTIVE')`,
      [agentAMembership, tenant, branch, agentAUser, agentBMembership, agentBUser, reviewerMembership, reviewerUser, grantMembership, grantUser],
    );
    await admin.query(
      `INSERT INTO app.intake_review_grants (main_agent_id, app_user_id) VALUES ($1, $2)`,
      [tenant, grantUser],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $3, 'CUS-PLACEHOLDER-S', 'Placeholder', 'Sender'),
         ($2, $3, 'CUS-PLACEHOLDER-R', 'Placeholder', 'Receiver')`,
      [placeholderSender, placeholderReceiver, tenant],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
         sender_given_name, sender_family_name, receiver_given_name, receiver_family_name,
         provider_resolution, actor_user_id
       ) VALUES (
         $1, $2, 'TRF-APPROVAL', $3, $4,
         424242, 0, 424242, 'USD', 'DRAFT',
         'Placeholder', 'Sender', 'Placeholder', 'Receiver',
         'NONE', $5
       )`,
      [remittanceId, tenant, placeholderSender, placeholderReceiver, agentAUser],
    );

    const maker = await sign(makerAuth);
    const approver = await sign(approverAuth);
    const agentA = await sign(agentAAuth);
    const agentB = await sign(agentBAuth);
    const reviewer = await sign(reviewerAuth);
    const granted = await sign(grantAuth);
    const headers = { authorization: `Bearer ${agentA}`, "x-membership-id": agentAMembership };
    const demos = await app.inject({
      method: "POST",
      url: "/customer-forms/demonstrations",
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(demos.statusCode, 200);
    const forms = demos.json() as Array<{ id: string; formKey: string; fields: Array<Record<string, unknown>> }>;
    for (const form of forms) {
      assert.equal((await app.inject({
        method: "POST",
        url: `/customer-forms/${form.id}/publication`,
        headers: { authorization: `Bearer ${approver}` },
      })).statusCode, 200);
    }
    const usa = forms.find((form) => form.formKey === "demo-usa-sender");
    assert.ok(usa);
    const receiverForm = await app.inject({
      method: "POST",
      url: "/customer-forms",
      headers: { authorization: `Bearer ${maker}` },
      payload: {
        title: "USA demonstration (receiver)",
        scopeCountry: "US",
        scopeRegion: null,
        intakeRole: "RECEIVER",
        fields: usa.fields.map((item) => ({
          fieldKey: item.fieldKey,
          label: item.label,
          requirement: item.requirement,
          conditionField: item.conditionField ?? null,
          conditionEquals: item.conditionEquals ?? null,
        })),
        documents: [{ documentType: "PASSPORT", requirement: "OPTIONAL" }],
      },
    });
    assert.equal(receiverForm.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${receiverForm.json().id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);

    async function openIntake(country: string, role = "SENDER", linked = false): Promise<string> {
      await admin.query(`UPDATE app.sub_agents SET country_code = $1 WHERE id = $2`, [country, branch]);
      const opened = await app.inject({
        method: "POST",
        url: "/customer-intakes",
        headers,
        payload: {
          residenceCountry: country,
          intakeRole: role,
          ...(linked ? { remittanceId, capture: "whatsapp", whatsappE164: "+15551238801", consent: true } : {}),
        },
      });
      assert.equal(opened.statusCode, 200);
      return opened.json().id as string;
    }

    const employed = await openIntake("US");
    const blocked = await app.inject({
      method: "POST",
      url: `/customer-intakes/${employed}/submission`,
      headers,
      payload: { firstName: "Ada", lastName: "Lovelace", answers: { employment_status: "employed" } },
    });
    assert.equal(blocked.statusCode, 400);
    assert.equal(blocked.json().field, "employer_name");

    const notEmployed = await openIntake("US");
    const accepted = await app.inject({
      method: "POST",
      url: `/customer-intakes/${notEmployed}/submission`,
      headers,
      payload: { firstName: "Ada", lastName: "Lovelace", answers: { employment_status: "unemployed" } },
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.json().employerName, null);

    const kenya = await openIntake("KE");
    const kenyaView = await app.inject({ method: "GET", url: `/customer-intakes/${kenya}`, headers });
    assert.equal(kenyaView.statusCode, 200);
    const kenyaEmployer = (kenyaView.json().fields as Array<{ fieldKey: string; effectiveRequirement: string }>)
      .find((field) => field.fieldKey === "employer_name");
    assert.equal(kenyaEmployer?.effectiveRequirement, "hidden");
    const kenyaSubmit = await app.inject({
      method: "POST",
      url: `/customer-intakes/${kenya}/submission`,
      headers,
      payload: { firstName: "Wanjirū", lastName: "Kamau", answers: { employer_name: "Nairobi Works" } },
    });
    assert.equal(kenyaSubmit.statusCode, 200);
    assert.equal(kenyaSubmit.json().employerName, null);
    const kenyaStored = await admin.query(
      `SELECT count(*)::int AS count FROM app.customer_intake_answers WHERE intake_session_id = $1 AND field_key = 'employer_name'`,
      [kenya],
    );
    assert.equal(kenyaStored.rows[0]?.count, 0);

    const unnamed = await openIntake("US");
    const draft = await app.inject({
      method: "PUT",
      url: `/customer-intakes/${unnamed}`,
      headers,
      payload: { firstName: "NoLast" },
    });
    assert.equal(draft.statusCode, 200);
    const missingLast = await app.inject({
      method: "POST",
      url: `/customer-intakes/${unnamed}/submission`,
      headers,
      payload: { firstName: "NoLast", answers: { employment_status: "unemployed" } },
    });
    assert.equal(missingLast.statusCode, 400);
    assert.equal(missingLast.json().field, "last_name");
    const unnamedCustomers = await admin.query(`SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'NoLast'`);
    assert.equal(unnamedCustomers.rows[0]?.count, 0);

    const maria = await openIntake("US", "SENDER", true);
    const sent = await app.inject({
      method: "POST",
      url: `/customer-intakes/${maria}/whatsapp-link`,
      headers,
    });
    assert.equal(sent.statusCode, 200);
    const firstSecret = (whatsapp.sent.at(-1)?.body ?? "").split("#")[1] ?? "";
    assert.equal(firstSecret.length > 20, true);
    const exchanged = await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: firstSecret },
    });
    assert.equal(exchanged.statusCode, 200);
    const browserToken = exchanged.json().browserToken as string;
    const openedCapture = await app.inject({
      method: "POST",
      url: "/intake-links/captures",
      headers: { "x-intake-token": browserToken },
      payload: { documentType: "PASSPORT", side: "FRONT", contentType: "image/jpeg", byteSize: jpeg.length },
    });
    assert.equal(openedCapture.statusCode, 200);
    const uploaded = await app.inject({
      method: "PUT",
      url: `/intake-links/captures/${openedCapture.json().captureId}`,
      headers: { "x-intake-token": browserToken, "content-type": "image/jpeg", "x-document-fixture": "accented-name" },
      payload: jpeg,
    });
    assert.equal(uploaded.statusCode, 200);
    const quarantineKey = (await admin.query(`SELECT btrim(object_key) AS object_key FROM app.intake_document_captures WHERE intake_session_id = $1`, [maria])).rows[0]?.object_key as string;
    const mariaSubmit = await app.inject({
      method: "POST",
      url: "/intake-links/submission",
      headers: { "x-intake-token": browserToken },
      payload: { firstName: "José", lastName: "Álvarez López", confirmNames: true, answers: { employment_status: "unemployed" } },
    });
    assert.equal(mariaSubmit.statusCode, 200);
    const correction = await app.inject({
      method: "POST",
      url: `/customer-intakes/${maria}/correction`,
      headers,
      payload: { reason: "check the surname" },
    });
    assert.equal(correction.statusCode, 200);
    assert.equal(correction.json().operatorStatus, "CORRECTION_REQUESTED");
    assert.equal(JSON.stringify(correction.json()).includes(firstSecret), false);
    const secondSecret = (whatsapp.sent.at(-1)?.body ?? "").split("#")[1] ?? "";
    assert.notEqual(secondSecret, firstSecret);
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: firstSecret },
    })).statusCode, 403);
    const correctedExchange = await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: secondSecret },
    });
    assert.equal(correctedExchange.statusCode, 200);
    const correctedToken = correctedExchange.json().browserToken as string;
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/submission",
      headers: { "x-intake-token": correctedToken },
      payload: { firstName: "Maria", lastName: "Alvarez", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 200);

    const decision = await app.inject({ method: "GET", url: `/customer-intakes/${maria}/decision`, headers });
    assert.equal(decision.statusCode, 200);
    const decisionBody = JSON.stringify(decision.json());
    assert.equal(decisionBody.includes("424242"), false);
    assert.equal(decisionBody.includes("sourceAmount"), false);
    const surname = (decision.json().differences as Array<{ fieldKey: string; confirmed: string | null; differs: boolean }>)
      .find((field) => field.fieldKey === "surname");
    assert.equal(surname?.confirmed, "Alvarez");
    assert.equal(surname?.differs, true);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customer-intakes/${maria}/decision`,
      headers: { authorization: `Bearer ${agentB}`, "x-membership-id": agentBMembership },
    })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customer-intakes/${maria}`,
      headers: { authorization: `Bearer ${agentB}`, "x-membership-id": agentBMembership },
    })).statusCode, 404);
    const agentBList = await app.inject({
      method: "GET",
      url: "/customer-intakes",
      headers: { authorization: `Bearer ${agentB}`, "x-membership-id": agentBMembership },
    });
    assert.equal(agentBList.statusCode, 200);
    assert.equal((agentBList.json() as Array<{ id: string }>).some((row) => row.id === maria), false);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customer-intakes/${maria}/decision`,
      headers: { authorization: `Bearer ${granted}`, "x-membership-id": grantMembership },
    })).statusCode, 200);

    const approved = await app.inject({
      method: "POST",
      url: `/customer-intakes/${maria}/approval`,
      headers,
    });
    assert.equal(approved.statusCode, 200);
    assert.equal(JSON.stringify(approved.json()).includes("objectKey"), false);
    const customerId = approved.json().customerId as string;
    const again = await app.inject({
      method: "POST",
      url: `/customer-intakes/${maria}/approval`,
      headers,
    });
    assert.equal(again.statusCode, 200);
    assert.equal(again.json().customerId, customerId);
    assert.equal(again.json().replayed, true);
    const mariaCount = await admin.query(`SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'Maria' AND family_name = 'Alvarez'`);
    assert.equal(mariaCount.rows[0]?.count, 1);
    const draftRead = await app.inject({
      method: "GET",
      url: `/transfers/${remittanceId}/draft`,
      headers: { authorization: `Bearer ${agentA}` },
    });
    assert.equal(draftRead.statusCode, 200);
    assert.equal(draftRead.json().senderName, "Maria Alvarez");
    const participations = await admin.query(
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE remittance_id = $1`,
      [remittanceId],
    );
    assert.equal(participations.rows[0]?.count, 0);
    const document = await admin.query(`SELECT id FROM app.customer_documents WHERE customer_id = $1`, [customerId]);
    const documentId = document.rows[0]?.id as string;
    assert.equal(typeof documentId, "string");
    assert.equal((await app.inject({
      method: "GET",
      url: `/customers/${customerId}/documents/${documentId}/file`,
      headers: { authorization: `Bearer ${agentA}` },
    })).statusCode, 404);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customers/${customerId}/documents/${documentId}/file`,
      headers: { authorization: `Bearer ${agentB}` },
    })).statusCode, 404);
    const file = await app.inject({
      method: "GET",
      url: `/customers/${customerId}/documents/${documentId}/file`,
      headers: { authorization: `Bearer ${reviewer}` },
    });
    assert.equal(file.statusCode, 200);
    assert.equal(file.headers["cache-control"], "no-store");

    await admin.query(`
      INSERT INTO app.country_catalog (code, name)
      SELECT 'US', 'United States'
      WHERE NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE btrim(code) = 'US')
    `);
    await admin.query(`
      INSERT INTO app.city_catalog (country_code, name, timezone)
      SELECT 'US', 'New York', 'America/New_York'
      WHERE NOT EXISTS (
        SELECT 1 FROM app.city_catalog WHERE btrim(country_code) = 'US' AND lower(btrim(name)) = 'new york'
      )
    `);
    const receiver = await openIntake("US", "RECEIVER");
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${receiver}/submission`,
      headers,
      payload: {
        firstName: "Maria",
        lastName: "Alvarez",
        residenceCountry: "US",
        residenceRegion: "New York",
        answers: { employment_status: "unemployed" },
      },
    })).statusCode, 200);
    const matched = await app.inject({
      method: "POST",
      url: `/customer-intakes/${receiver}/approval`,
      headers,
    });
    assert.equal(matched.statusCode, 409);
    assert.equal(matched.json().error, "possible_match");
    assert.equal(JSON.stringify(matched.json()).includes("424242"), false);
    assert.equal((matched.json().possibleMatches as Array<{ customerId: string }>).some((match) => match.customerId === customerId), true);
    const reused = await app.inject({
      method: "POST",
      url: `/customer-intakes/${receiver}/approval`,
      headers,
      payload: { resolution: "same_person", customerId },
    });
    assert.equal(reused.statusCode, 200);
    assert.equal(reused.json().customerId, customerId);
    const stillOne = await admin.query(`SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'Maria' AND family_name = 'Alvarez'`);
    assert.equal(stillOne.rows[0]?.count, 1);

    const retained = await openIntake("US");
    const retainedCapture = await app.inject({
      method: "POST",
      url: `/customer-intakes/${retained}/captures`,
      headers,
      payload: { documentType: "PASSPORT", side: "FRONT", contentType: "image/jpeg", byteSize: jpeg.length },
    });
    assert.equal((await app.inject({
      method: "PUT",
      url: `/customer-intakes/${retained}/captures/${retainedCapture.json().captureId}`,
      headers: { ...headers, "content-type": "image/jpeg", "x-document-fixture": "accented-name" },
      payload: jpeg,
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${retained}/submission`,
      headers,
      payload: { firstName: "Retain", lastName: "Photo", confirmNames: true, answers: { employment_status: "unemployed" } },
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${retained}/rejection`,
      headers,
      payload: { reason: "unusable photo" },
    })).statusCode, 200);
    const retainedKey = (await admin.query(
      `SELECT btrim(object_key) AS object_key FROM app.intake_document_captures WHERE intake_session_id = $1`,
      [retained],
    )).rows[0]?.object_key as string;
    await admin.query(
      `UPDATE app.intake_document_captures SET retain_until = clock_timestamp() - interval '1 minute' WHERE intake_session_id = $1`,
      [retained],
    );
    const purged = await app.inject({ method: "POST", url: "/customer-intakes/retention", headers });
    assert.equal(purged.statusCode, 200);
    assert.equal(purged.json().deleted >= 1, true);
    assert.equal(JSON.stringify(purged.json()).includes(retainedKey), false);
    assert.equal(await storage.read("customer-documents-quarantine", retainedKey), null);
    const cleared = await admin.query(
      `SELECT count(*)::int AS count FROM app.intake_extraction_fields
       WHERE intake_session_id = $1 AND suggested_value IS NOT NULL`,
      [retained],
    );
    assert.equal(cleared.rows[0]?.count, 0);
    const audit = await admin.query(
      `SELECT metadata::text AS metadata FROM app.audit_events WHERE action IN ('intake_approve', 'intake_correction', 'intake_reject')`,
    );
    const auditText = audit.rows.map((row) => row.metadata).join("");
    assert.equal(auditText.includes("Maria"), false);
    assert.equal(auditText.includes("Alvarez"), false);
    const log = lines.join("");
    assert.equal(log.includes(firstSecret), false);
    assert.equal(log.includes(secondSecret), false);
    assert.equal(log.includes(quarantineKey), false);
    assert.equal(log.includes("ZX998877"), false);
    assert.equal(log.includes("424242"), false);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
