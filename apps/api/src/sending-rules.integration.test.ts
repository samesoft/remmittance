import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secretKey = "sending-rules-secret";

const tenant = "b8111111-1111-4111-8111-111111111010";
const branch = "b8111111-1111-4111-8111-111111111011";
const makerUser = "b8111111-1111-4111-8111-111111111101";
const makerAuth = "b8111111-1111-4111-8111-111111111102";
const approverUser = "b8111111-1111-4111-8111-111111111103";
const approverAuth = "b8111111-1111-4111-8111-111111111104";
const operatorUser = "b8111111-1111-4111-8111-111111111201";
const operatorAuth = "b8111111-1111-4111-8111-111111111202";
const operatorMembership = "b8111111-1111-4111-8111-111111111203";
const maria = "b8111111-1111-4111-8111-111111111301";
const daniel = "b8111111-1111-4111-8111-111111111302";
const beth = "b8111111-1111-4111-8111-111111111303";
const eve = "b8111111-1111-4111-8111-111111111304";
const unmatched = "b8111111-1111-4111-8111-111111111305";
const placeholder = "b8111111-1111-4111-8111-111111111306";
const remittanceId = "b8111111-1111-4111-8111-111111111401";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secretKey));
}

test("regional sending rules and optional customer limits stay separate from funding caps", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret: secretKey,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    sendingRules: database.sendingRules,
  });

  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(`UPDATE app.currencies SET is_enabled = false WHERE code <> 'USD'`);
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'rules-demo', 'Rules Demo', 'Rules Demo LLC', 'ACTIVE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status)
       VALUES ($1, $2, 'central', 'Central', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Rule maker'),
         ($3, $4, 'Rule approver'),
         ($5, $6, 'Operator')`,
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
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name, residence_country, residence_region) VALUES
         ($1, $6, 'CUS-MARIA', 'Maria', 'Santos', 'US', 'Region A'),
         ($2, $6, 'CUS-DANIEL', 'Daniel', 'Owens', 'US', 'Region A'),
         ($3, $6, 'CUS-BETH', 'Beth', 'Njeri', 'US', 'Region B'),
         ($4, $6, 'CUS-EVE', 'Eve', 'Achieng', 'US', 'Region A'),
         ($5, $6, 'CUS-NONE', 'No', 'Policy', 'KE', NULL)`,
      [maria, daniel, beth, eve, unmatched, tenant],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name)
       VALUES ($1, $2, 'CUS-PLACE', 'Placeholder', 'Receiver')`,
      [placeholder, tenant],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
         sender_given_name, sender_family_name, receiver_given_name, receiver_family_name,
         provider_resolution, actor_user_id
       ) VALUES (
         $1, $2, 'TRF-PURPOSE', $3, $4,
         1000, 0, 1000, 'USD', 'DRAFT',
         'Maria', 'Santos', 'Placeholder', 'Receiver',
         'NONE', $5
       )`,
      [remittanceId, tenant, maria, placeholder, operatorUser],
    );
    const today = (await admin.query(
      `SELECT to_char((timezone('Africa/Nairobi', clock_timestamp()))::date, 'YYYY-MM-DD') AS today`,
    )).rows[0]?.today as string;

    const maker = await sign(makerAuth);
    const approver = await sign(approverAuth);
    const operator = await sign(operatorAuth);
    const makerHeaders = { authorization: `Bearer ${maker}` };
    const approverHeaders = { authorization: `Bearer ${approver}` };

    async function draftRule(scopeRegion: string | null, singleMode: string, singleAmount: number | null, monthlyMode: string, monthlyAmount: number | null, effectiveOn: string) {
      return app.inject({
        method: "POST",
        url: "/sending-rules",
        headers: makerHeaders,
        payload: {
          mainAgentId: tenant,
          scopeCountry: "US",
          scopeRegion,
          singleMode,
          singleAmountMinor: singleAmount,
          monthlyMode,
          monthlyAmountMinor: monthlyAmount,
          currencyCode: "USD",
          timezone: "Africa/Nairobi",
          effectiveOn,
        },
      });
    }

    const country = await draftRule(null, "SET_AMOUNT", 10000, "SET_AMOUNT", 9000, "2026-01-01");
    assert.equal(country.statusCode, 200);
    assert.match(country.json().preview.thresholdMeaning, /exactly equal to the threshold passes/);
    assert.equal((await app.inject({
      method: "POST",
      url: `/sending-rules/${country.json().id}/publication`,
      headers: makerHeaders,
    })).statusCode, 403);
    assert.equal((await app.inject({
      method: "POST",
      url: "/sending-rules",
      headers: { authorization: `Bearer ${operator}` },
      payload: country.json() && {
        mainAgentId: tenant,
        scopeCountry: "US",
        scopeRegion: null,
        singleMode: "NO_THRESHOLD",
        singleAmountMinor: null,
        monthlyMode: "NO_THRESHOLD",
        monthlyAmountMinor: null,
        currencyCode: "USD",
        timezone: "Africa/Nairobi",
        effectiveOn: "2026-01-01",
      },
    })).statusCode, 403);

    assert.equal((await app.inject({
      method: "POST",
      url: `/sending-rules/${country.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 200);
    const regionA = await draftRule("Region A", "INHERIT", null, "SET_AMOUNT", 5000, "2026-01-01");
    const regionB = await draftRule("Region B", "INHERIT", null, "SET_AMOUNT", 3000, "2026-01-01");
    assert.equal(regionA.statusCode, 200);
    assert.equal(regionA.json().preview.single.effective, 10000);
    assert.equal(regionA.json().preview.monthly.effective, 5000);
    assert.equal(regionB.statusCode, 200);
    for (const rule of [regionA, regionB]) {
      assert.equal((await app.inject({
        method: "POST",
        url: `/sending-rules/${rule.json().id}/publication`,
        headers: approverHeaders,
      })).statusCode, 200);
    }

    const mariaLimits = await app.inject({
      method: "GET",
      url: `/customers/${maria}/sending-limits`,
      headers: makerHeaders,
    });
    assert.equal(mariaLimits.statusCode, 200);
    assert.equal(mariaLimits.json().notice, "Uses regional policy");
    assert.equal(mariaLimits.json().monthly.effective, 5000);
    assert.equal(mariaLimits.json().single.effective, 10000);
    assert.equal(mariaLimits.json().monthStart.endsWith("-01"), true);

    const danielDraft = await app.inject({
      method: "POST",
      url: `/customers/${daniel}/sending-limits`,
      headers: makerHeaders,
      payload: {
        singleMode: "NONE",
        singleAmountMinor: null,
        monthlyMode: "SET_AMOUNT",
        monthlyAmountMinor: 2000,
        reason: "Example stricter monthly limit",
        effectiveOn: "2026-01-01",
        expiresOn: null,
      },
    });
    assert.equal(danielDraft.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-sending-limits/${danielDraft.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 200);
    const danielLimits = await app.inject({ method: "GET", url: `/customers/${daniel}/sending-limits`, headers: makerHeaders });
    assert.equal(danielLimits.json().monthly.effective, 2000);
    assert.equal(danielLimits.json().monthly.individual, 2000);
    assert.equal(danielLimits.json().monthly.regional, 5000);
    const mariaAfterDaniel = await app.inject({ method: "GET", url: `/customers/${maria}/sending-limits`, headers: makerHeaders });
    assert.equal(mariaAfterDaniel.json().monthly.effective, 5000);
    assert.equal(mariaAfterDaniel.json().monthly.individual, null);
    const bethLimits = await app.inject({ method: "GET", url: `/customers/${beth}/sending-limits`, headers: makerHeaders });
    assert.equal(bethLimits.json().monthly.effective, 3000);

    const lowered = await draftRule("Region A", "INHERIT", null, "SET_AMOUNT", 1500, today);
    assert.equal(lowered.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/sending-rules/${lowered.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: `/customers/${maria}/sending-limits`, headers: makerHeaders })).json().monthly.effective, 1500);
    assert.equal((await app.inject({ method: "GET", url: `/customers/${daniel}/sending-limits`, headers: makerHeaders })).json().monthly.effective, 1500);
    const storedLimits = await admin.query(
      `SELECT c.given_name, l.monthly_amount_minor
       FROM app.customers c
       LEFT JOIN app.customer_sending_limits l ON l.customer_id = c.id
       WHERE c.id IN ($1, $2)`,
      [maria, daniel],
    );
    assert.equal(storedLimits.rows.find((row) => row.given_name === "Maria")?.monthly_amount_minor, null);
    assert.equal(Number(storedLimits.rows.find((row) => row.given_name === "Daniel")?.monthly_amount_minor), 2000);

    const tooHigh = await app.inject({
      method: "POST",
      url: `/customers/${beth}/sending-limits`,
      headers: makerHeaders,
      payload: {
        singleMode: "NONE",
        singleAmountMinor: null,
        monthlyMode: "SET_AMOUNT",
        monthlyAmountMinor: 6000,
        reason: "Above the regional example",
        effectiveOn: "2026-01-01",
        expiresOn: null,
      },
    });
    assert.equal(tooHigh.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-sending-limits/${tooHigh.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 400);

    const eveDraft = await app.inject({
      method: "POST",
      url: `/customers/${eve}/sending-limits`,
      headers: makerHeaders,
      payload: {
        singleMode: "NONE",
        singleAmountMinor: null,
        monthlyMode: "SET_AMOUNT",
        monthlyAmountMinor: 1000,
        reason: "Example expiring limit",
        effectiveOn: "2026-11-01",
        expiresOn: today,
      },
    });
    assert.equal(eveDraft.statusCode, 200);
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-sending-limits/${eveDraft.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 200);
    const eveLimits = await app.inject({ method: "GET", url: `/customers/${eve}/sending-limits`, headers: makerHeaders });
    assert.equal(eveLimits.json().notice, "Uses regional policy");
    assert.equal(eveLimits.json().monthly.effective, 1500);
    assert.equal(eveLimits.json().monthly.individual, null);

    const missing = await app.inject({ method: "GET", url: `/customers/${unmatched}/sending-limits`, headers: makerHeaders });
    assert.equal(missing.json().release, "blocked");
    assert.equal(missing.json().reason, "missing_configuration");
    const bypass = await app.inject({
      method: "POST",
      url: `/customers/${unmatched}/sending-limits`,
      headers: makerHeaders,
      payload: {
        singleMode: "SET_AMOUNT",
        singleAmountMinor: 100,
        monthlyMode: "NONE",
        monthlyAmountMinor: null,
        reason: "Cannot replace a missing policy",
        effectiveOn: "2026-01-01",
        expiresOn: null,
      },
    });
    assert.equal((await app.inject({
      method: "POST",
      url: `/customer-sending-limits/${bypass.json().id}/publication`,
      headers: approverHeaders,
    })).statusCode, 409);

    const purposes = await app.inject({ method: "GET", url: "/transfer-purposes", headers: makerHeaders });
    assert.equal(purposes.statusCode, 200);
    const codes = (purposes.json() as Array<{ code: string }>).map((purpose) => purpose.code);
    assert.deepEqual(codes, ["FAMILY_SUPPORT", "EDUCATION", "MEDICAL", "LIVING_EXPENSES", "BUSINESS_PAYMENT", "OTHER"]);
    const recorded = await app.inject({
      method: "POST",
      url: `/transfers/${remittanceId}/purpose`,
      headers: { authorization: `Bearer ${operator}` },
      payload: { code: "FAMILY_SUPPORT" },
    });
    assert.equal(recorded.statusCode, 200);
    assert.equal(recorded.json().purposeLabel, "Family support");
    assert.equal((await app.inject({
      method: "PUT",
      url: "/transfer-purposes/FAMILY_SUPPORT",
      headers: approverHeaders,
      payload: { label: "Support for family" },
    })).statusCode, 200);
    const snapshot = await admin.query(`SELECT purpose_code, purpose_label FROM app.remittances WHERE id = $1`, [remittanceId]);
    assert.equal(snapshot.rows[0]?.purpose_code, "FAMILY_SUPPORT");
    assert.equal(snapshot.rows[0]?.purpose_label, "Family support");
    assert.equal((await app.inject({
      method: "POST",
      url: `/transfers/${remittanceId}/purpose`,
      headers: { authorization: `Bearer ${operator}` },
      payload: { code: "OTHER" },
    })).statusCode, 400);
    const customerPurpose = await admin.query(`SELECT count(*)::int AS count FROM app.customers WHERE id = $1`, [maria]);
    assert.equal(customerPurpose.rows[0]?.count, 1);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
