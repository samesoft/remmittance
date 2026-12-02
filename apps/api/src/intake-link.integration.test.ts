import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Writable } from "node:stream";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";
import { createFakeWhatsAppSender } from "./whatsapp";
import { createScriptedPayoutProvider } from "./payout-provider";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secretKey = "intake-link-secret";

const tenant = "e5111111-1111-4111-8111-111111111010";
const branch = "e5111111-1111-4111-8111-111111111011";
const makerUser = "e5111111-1111-4111-8111-111111111101";
const makerAuth = "e5111111-1111-4111-8111-111111111102";
const approverUser = "e5111111-1111-4111-8111-111111111103";
const approverAuth = "e5111111-1111-4111-8111-111111111104";
const operatorUser = "e5111111-1111-4111-8111-111111111201";
const operatorAuth = "e5111111-1111-4111-8111-111111111202";
const operatorMembership = "e5111111-1111-4111-8111-111111111203";
const sender = "e5111111-1111-4111-8111-111111111301";
const receiver = "e5111111-1111-4111-8111-111111111302";
const remittance = "e5111111-1111-4111-8111-111111111303";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secretKey));
}

test("intake links survive preview and reject expired, revoked, and replayed use", { skip }, async () => {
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
    transfers: database.transfers,
    payoutProvider: createScriptedPayoutProvider("unknown"),
    callbackSecret: "intake-link-callback",
    customerForms: database.customerForms,
    intakeLinks: database.intakeLinks,
    intakeReview: database.intakeReview,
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
      `INSERT INTO app.platform_companies (
         legal_name, email, phone, address_line1, locality, country_code, timezone, default_currency_code
       ) VALUES (
         'Link Remit Ltd', 'desk@example.com', '+15551001000', '1 Link Street', 'Boston', 'US', 'UTC', 'USD'
       )`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'link-demo', 'Link Demo', 'Link Demo LLC', 'ACTIVE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, country_code, status)
       VALUES ($1, $2, 'central', 'Central', 'US', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Link maker'), ($3, $4, 'Link approver'), ($5, $6, 'Link operator')`,
      [makerUser, makerAuth, approverUser, approverAuth, operatorUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN'), ($2, 'PLATFORM_ADMIN')`,
      [makerUser, approverUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role, access_status)
       VALUES ($1, $2, $3, $4, 'OPERATOR', 'ACTIVE')`,
      [operatorMembership, tenant, branch, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $3, 'CUS-LINK-S', 'Hidden', 'Sender'),
         ($2, $3, 'CUS-LINK-R', 'Hidden', 'Receiver')`,
      [sender, receiver, tenant],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status, actor_user_id
       ) VALUES ($1, $2, 'TRF-LINK-1', $3, $4, 25000, 0, 25000, 'USD', 'DRAFT', $5)`,
      [remittance, tenant, sender, receiver, operatorUser],
    );

    const maker = await sign(makerAuth);
    const approver = await sign(approverAuth);
    const operator = await sign(operatorAuth);
    const operatorHeaders = { authorization: `Bearer ${operator}`, "x-membership-id": operatorMembership };
    const demos = await app.inject({
      method: "POST",
      url: "/customer-forms/demonstrations",
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(demos.statusCode, 200);
    const usa = (demos.json() as Array<{ id: string; formKey: string }>).find((form) => form.formKey === "demo-usa-sender");
    assert.ok(usa);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-forms/${usa.id}/publication`,
      headers: { authorization: `Bearer ${approver}` },
    })).statusCode, 200);

    const denied = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: { residenceCountry: "US", intakeRole: "SENDER", capture: "whatsapp", whatsappE164: "+15551239999", consent: false },
    });
    assert.equal(denied.statusCode, 400);

    const opened = await app.inject({
      method: "POST",
      url: "/customer-intakes",
      headers: operatorHeaders,
      payload: {
        residenceCountry: "US",
        intakeRole: "SENDER",
        capture: "whatsapp",
        whatsappE164: "+15551239999",
        consent: true,
        remittanceId: remittance,
      },
    });
    assert.equal(opened.statusCode, 200);
    assert.equal(opened.json().operatorStatus, "NOT_SENT");
    const intakeId = opened.json().id as string;

    const sent = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intakeId}/whatsapp-link`,
      headers: operatorHeaders,
    });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().operatorStatus, "SENT");
    assert.equal(sent.json().deliveryStatus, "SENT");
    const message = whatsapp.sent[0]?.body ?? "";
    const invitationSecret = message.split("#")[1] ?? "";
    assert.equal(message.startsWith("Link Remit Ltd: continue your intake on our website. http://127.0.0.1:3000/intake/open#"), true);
    assert.equal(message.includes("25000"), false);
    assert.equal(message.includes("Hidden"), false);
    assert.equal(message.includes("TRF-LINK-1"), false);
    assert.equal(JSON.stringify(sent.json()).includes(invitationSecret), false);

    const preview = await app.inject({
      method: "GET",
      url: `/intake-links/preview?token=${invitationSecret}`,
    });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.headers["cache-control"], "no-store");
    assert.equal(preview.headers["referrer-policy"], "no-referrer");
    const hash = createHash("sha256").update(invitationSecret).digest("hex");
    const stored = await admin.query(`SELECT status FROM app.customer_intake_invitations WHERE token_sha256 = $1`, [hash]);
    assert.equal(stored.rows[0]?.status, "ACTIVE");
    assert.equal(lines.join("").includes(invitationSecret), false);

    const mobilesBefore = await admin.query(`SELECT count(*)::int AS count FROM app.customer_mobile_assignments`);
    const exchanged = await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: invitationSecret },
    });
    assert.equal(exchanged.statusCode, 200);
    const browserToken = exchanged.json().browserToken as string;
    assert.equal(JSON.stringify(exchanged.json()).includes(sender), false);
    assert.equal(JSON.stringify(exchanged.json()).includes("25000"), false);
    const saved = await app.inject({
      method: "PUT",
      url: "/intake-links/session",
      headers: { "x-intake-token": browserToken },
      payload: { firstName: "José" },
    });
    assert.equal(saved.statusCode, 200);
    const resumedExchange = await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: invitationSecret },
    });
    const resumedToken = resumedExchange.json().browserToken as string;
    assert.equal((await app.inject({
      method: "GET",
      url: "/intake-links/session",
      headers: { "x-intake-token": browserToken },
    })).statusCode, 403);
    const resumed = await app.inject({
      method: "GET",
      url: "/intake-links/session",
      headers: { "x-intake-token": resumedToken },
    });
    assert.equal(resumed.statusCode, 200);
    assert.equal(resumed.json().firstName, "José");

    const submitPayload = {
      firstName: "José",
      lastName: "Álvarez López",
      answers: { employment_status: "unemployed" },
    };
    const firstSubmit = await app.inject({
      method: "POST",
      url: "/intake-links/submission",
      headers: { "x-intake-token": resumedToken },
      payload: submitPayload,
    });
    const secondSubmit = await app.inject({
      method: "POST",
      url: "/intake-links/submission",
      headers: { "x-intake-token": resumedToken },
      payload: submitPayload,
    });
    assert.equal(firstSubmit.statusCode, 200);
    assert.equal(secondSubmit.statusCode, 200);
    assert.equal(secondSubmit.json().replayed, true);
    assert.equal(JSON.stringify(secondSubmit.json()).includes("customerId"), false);
    const createdCustomers = await admin.query(
      `SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'José'`,
    );
    assert.equal(createdCustomers.rows[0]?.count, 0);
    const approvedLink = await app.inject({
      method: "POST",
      url: `/customer-intakes/${intakeId}/approval`,
      headers: operatorHeaders,
    });
    assert.equal(approvedLink.statusCode, 200);
    const createdAfterApproval = await admin.query(
      `SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'José'`,
    );
    assert.equal(createdAfterApproval.rows[0]?.count, 1);
    const mobilesAfter = await admin.query(
      `SELECT count(*)::int AS count FROM app.customer_mobile_assignments WHERE e164 = '+15551239999'`,
    );
    assert.equal(mobilesBefore.rows[0]?.count >= 0, true);
    assert.equal(mobilesAfter.rows[0]?.count, 0);

    assert.equal((await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${resumedToken}` },
    })).statusCode, 401);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customers/${sender}`,
      headers: { authorization: `Bearer ${resumedToken}`, "x-intake-token": resumedToken },
    })).statusCode, 401);
    assert.equal((await app.inject({
      method: "GET",
      url: `/customers/${sender}/transfers`,
      headers: { authorization: `Bearer ${resumedToken}`, "x-intake-token": resumedToken },
    })).statusCode, 401);

    async function sendAnother(): Promise<{ intakeId: string; secret: string }> {
      const created = await app.inject({
        method: "POST",
        url: "/customer-intakes",
        headers: operatorHeaders,
        payload: {
          residenceCountry: "US",
          intakeRole: "SENDER",
          capture: "whatsapp",
          whatsappE164: "+15551239998",
          consent: true,
        },
      });
      assert.equal(created.statusCode, 200);
      const id = created.json().id as string;
      const delivery = await app.inject({
        method: "POST",
        url: `/customer-intakes/${id}/whatsapp-link`,
        headers: operatorHeaders,
      });
      assert.equal(delivery.statusCode, 200);
      return { intakeId: id, secret: (whatsapp.sent.at(-1)?.body ?? "").split("#")[1] ?? "" };
    }

    const expired = await sendAnother();
    await admin.query(
      `UPDATE app.customer_intake_invitations SET expires_at = clock_timestamp() - interval '1 minute'
       WHERE token_sha256 = $1`,
      [createHash("sha256").update(expired.secret).digest("hex")],
    );
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: expired.secret },
    })).statusCode, 403);

    const revoked = await sendAnother();
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${revoked.intakeId}/cancellation`,
      headers: operatorHeaders,
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: revoked.secret },
    })).statusCode, 403);

    const replaced = await sendAnother();
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${replaced.intakeId}/whatsapp-link`,
      headers: operatorHeaders,
    })).statusCode, 200);
    const currentSecret = (whatsapp.sent.at(-1)?.body ?? "").split("#")[1] ?? "";
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: replaced.secret },
    })).statusCode, 403);
    assert.equal((await app.inject({
      method: "POST",
      url: "/intake-links/exchange",
      payload: { secret: currentSecret },
    })).statusCode, 200);
    const switched = await app.inject({
      method: "POST",
      url: `/customer-intakes/${replaced.intakeId}/device-capture`,
      headers: operatorHeaders,
    });
    assert.equal(switched.statusCode, 200);
    assert.equal(switched.json().id, replaced.intakeId);
    assert.equal(switched.json().captureMode, "DEVICE");
    assert.equal(switched.json().operatorStatus, "IN_PROGRESS");
    const customersBeforeDevice = await admin.query(`SELECT count(*)::int AS count FROM app.customers`);
    const deviceSubmit = await app.inject({
      method: "POST",
      url: `/customer-intakes/${replaced.intakeId}/submission`,
      headers: operatorHeaders,
      payload: { firstName: "Asha", lastName: "Noor", answers: { employment_status: "unemployed" } },
    });
    assert.equal(deviceSubmit.statusCode, 200);
    const customersQueued = await admin.query(`SELECT count(*)::int AS count FROM app.customers`);
    assert.equal(customersQueued.rows[0]?.count, customersBeforeDevice.rows[0]?.count ?? 0);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-intakes/${replaced.intakeId}/approval`,
      headers: operatorHeaders,
    })).statusCode, 200);
    const customersAfterDevice = await admin.query(`SELECT count(*)::int AS count FROM app.customers`);
    assert.equal(customersAfterDevice.rows[0]?.count, (customersBeforeDevice.rows[0]?.count ?? 0) + 1);

    let limited = 0;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const blocked = await app.inject({
        method: "POST",
        url: "/intake-links/exchange",
        payload: { secret: `missing-${attempt}` },
      });
      if (blocked.statusCode === 429) {
        limited += 1;
      }
    }
    assert.equal(limited > 0, true);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
