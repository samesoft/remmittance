import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";

const tenant = "c8111111-1111-4111-8111-111111111010";
const otherTenant = "c8111111-1111-4111-8111-111111111011";
const branch = "c8111111-1111-4111-8111-111111111012";
const adminUser = "c8111111-1111-4111-8111-111111111101";
const operatorUser = "c8111111-1111-4111-8111-111111111102";
const sender = "c8111111-1111-4111-8111-111111111201";
const receiver = "c8111111-1111-4111-8111-111111111202";
const priorRemit = "c8111111-1111-4111-8111-111111111301";
const remitA = "c8111111-1111-4111-8111-111111111302";
const remitB = "c8111111-1111-4111-8111-111111111303";
const ruleId = "c8111111-1111-4111-8111-111111111401";

test("country actions use the existing monthly count", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  const other = new pg.Client({ connectionString });
  await admin.connect();
  await other.connect();
  try {
    await admin.query("TRUNCATE app.platform_companies, app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO UPDATE SET is_enabled = true`,
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, 'c8111111-1111-4111-8111-111111111111', 'Limit admin'),
         ($2, 'c8111111-1111-4111-8111-111111111112', 'Limit operator')`,
      [adminUser, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_ADMIN')`,
      [adminUser],
    );
    await admin.query(
      `INSERT INTO app.main_agents (
         id, code, name, legal_name, status, operating_country, sending_currency_code, compliance_timezone
       ) VALUES
         ($1, 'limit-home', 'Limit Home', 'Limit Home LLC', 'ACTIVE', 'KE', 'USD', 'Africa/Nairobi'),
         ($2, 'limit-other', 'Limit Other', 'Limit Other LLC', 'ACTIVE', 'US', 'USD', 'Africa/Nairobi')`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status, country_code)
       VALUES ($1, $2, 'so-desk', 'Somalia desk', 'ACTIVE', 'SO')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.memberships (main_agent_id, sub_agent_id, app_user_id, role, access_status)
       VALUES ($1, $2, $3, 'OPERATOR', 'ACTIVE')`,
      [tenant, branch, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.customers (
         id, main_agent_id, customer_reference, given_name, family_name, residence_country
       ) VALUES
         ($1, $3, 'CUS-LIMIT', 'Limit', 'Sender', 'US'),
         ($2, $3, 'CUS-LIMIT-R', 'Limit', 'Receiver', 'US')`,
      [sender, receiver, tenant],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         id, main_agent_id, scope_country, version_number, status, single_mode, monthly_mode, monthly_amount_minor,
         currency_code, timezone, effective_on, exact_limit_action, excess_policy, jurisdiction_basis,
         created_by, published_by, published_at
       ) VALUES (
         $1, $2, 'US', 1, 'PUBLISHED', 'NO_THRESHOLD', 'SET_AMOUNT', 100000,
         'USD', 'Africa/Nairobi', DATE '2026-01-01', 'CONTINUE', 'BANDS', 'SENDER_RESIDENCE',
         $3, $4, clock_timestamp()
       )`,
      [ruleId, tenant, operatorUser, adminUser],
    );
    await admin.query(
      `INSERT INTO app.sending_rule_excess_bands (rule_id, sort_order, from_exclusive_minor, to_inclusive_minor, action)
       VALUES
         ($1, 1, 0, 15000, 'REQUIRE_APPROVAL'),
         ($1, 2, 15000, NULL, 'BLOCK_AT_COUNTER')`,
      [ruleId],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
         sender_given_name, sender_family_name, receiver_given_name, receiver_family_name,
         provider_resolution, actor_user_id, purpose_code, purpose_label
       ) VALUES
         ($1, $4, 'TRF-PRIOR', $5, $6, 80000, 0, 80000, 'USD', 'PAYOUT_PENDING', 'Limit', 'Sender', 'Limit', 'Receiver', 'SUBMITTED', $7, 'FAMILY_SUPPORT', 'Family support'),
         ($2, $4, 'TRF-A', $5, $6, 15000, 0, 15000, 'USD', 'DRAFT', 'Limit', 'Sender', 'Limit', 'Receiver', 'NONE', $7, 'FAMILY_SUPPORT', 'Family support'),
         ($3, $4, 'TRF-B', $5, $6, 15000, 0, 15000, 'USD', 'DRAFT', 'Limit', 'Sender', 'Limit', 'Receiver', 'NONE', $7, 'FAMILY_SUPPORT', 'Family support')`,
      [priorRemit, remitA, remitB, tenant, sender, receiver, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.sender_usage_months (main_agent_id, sender_customer_id, month_start)
       VALUES ($1, $2, date_trunc('month', (timezone('Africa/Nairobi', clock_timestamp()))::date)::date)`,
      [tenant, sender],
    );
    await admin.query(
      `INSERT INTO app.sender_usage_entries (usage_month_id, remittance_id, principal_minor, status)
       SELECT id, $2, 80000, 'RESERVED'
       FROM app.sender_usage_months
       WHERE main_agent_id = $1 AND sender_customer_id = $3`,
      [tenant, priorRemit, sender],
    );

    const before = await counts(admin);
    const cases = [
      [19999, "CONTINUE"],
      [20000, "CONTINUE"],
      [20001, "REQUIRE_APPROVAL"],
      [35000, "REQUIRE_APPROVAL"],
      [35001, "BLOCK_AT_COUNTER"],
    ] as const;
    for (const [amount, decision] of cases) {
      const preview = await admin.query<{ result: { decision: string; priorCountedMinor?: number; excessMinor?: number } }>(
        `SELECT app.sender_limit_preview($1::uuid, $2::uuid, $3::bigint) AS result`,
        [adminUser, sender, amount],
      );
      assert.equal(preview.rows[0]?.result.decision, decision, String(amount));
      if (amount === 35000) {
        assert.equal(preview.rows[0]?.result.priorCountedMinor, 80000);
        assert.equal(preview.rows[0]?.result.excessMinor, 15000);
      }
    }
    const operatorPreview = await admin.query<{ result: Record<string, unknown> }>(
      `SELECT app.sender_limit_preview($1::uuid, $2::uuid, 35000::bigint) AS result`,
      [operatorUser, sender],
    );
    assert.equal(operatorPreview.rows[0]?.result.decision, "REQUIRE_APPROVAL");
    assert.equal("priorCountedMinor" in (operatorPreview.rows[0]?.result ?? {}), false);
    const after = await counts(admin);
    assert.deepEqual(after, before);

    const countries = await admin.query<{ code: string }>(
      `SELECT DISTINCT code FROM (
         SELECT btrim(operating_country) AS code FROM app.main_agents
         WHERE id = $1 AND deactivated_at IS NULL AND operating_country IS NOT NULL
         UNION
         SELECT btrim(country_code) AS code FROM app.sub_agents
         WHERE main_agent_id = $1 AND deactivated_at IS NULL AND country_code IS NOT NULL
       ) countries WHERE code ~ '^[A-Z]{2}$' ORDER BY code`,
      [tenant],
    );
    assert.deepEqual(countries.rows.map((row) => row.code), ["KE", "SO"]);

    await admin.query("BEGIN");
    const first = await admin.query<{ result: { decision: string; prior: number } }>(
      `SELECT app.sender_limit_measure($1::uuid, false) AS result`,
      [remitA],
    );
    assert.equal(first.rows[0]?.result.decision, "CONTINUE");
    const second = other.query("BEGIN").then(() => other.query<{ result: { decision: string; prior: number } }>(
      `SELECT app.sender_limit_measure($1::uuid, false) AS result`,
      [remitB],
    ));
    await admin.query(
      `INSERT INTO app.sender_usage_entries (usage_month_id, remittance_id, principal_minor, status)
       SELECT id, $2, 15000, 'RESERVED' FROM app.sender_usage_months
       WHERE main_agent_id = $1 AND sender_customer_id = $3`,
      [tenant, remitA, sender],
    );
    await admin.query("COMMIT");
    const secondResult = await second;
    await other.query("ROLLBACK");
    assert.equal(secondResult.rows[0]?.result.prior, 95000);
    assert.equal(secondResult.rows[0]?.result.decision, "REQUIRE_APPROVAL");

    await admin.query(
      `INSERT INTO app.sending_rule_versions (
         main_agent_id, scope_country, version_number, status, single_mode, monthly_mode, monthly_amount_minor,
         currency_code, timezone, effective_on, exact_limit_action, excess_policy, jurisdiction_basis,
         created_by, published_by, published_at
       ) VALUES (
         $1, 'US', 2, 'PUBLISHED', 'NO_THRESHOLD', 'SET_AMOUNT', 100000,
         'USD', 'Africa/Nairobi', (timezone('Africa/Nairobi', clock_timestamp()))::date, 'CONTINUE', 'BLOCK_ANY_EXCESS', 'SENDER_RESIDENCE',
         $2, $3, clock_timestamp()
       )`,
      [tenant, operatorUser, adminUser],
    );
    const blocked = await admin.query<{ result: { decision: string } }>(
      `SELECT app.sender_limit_preview($1::uuid, $2::uuid, 20001::bigint) AS result`,
      [adminUser, sender],
    );
    assert.equal(blocked.rows[0]?.result.decision, "BLOCK_AT_COUNTER");
  } finally {
    await admin.query("ROLLBACK").catch(() => undefined);
    await other.query("ROLLBACK").catch(() => undefined);
    await admin.end();
    await other.end();
  }
});

async function counts(admin: pg.Client): Promise<{ remittances: number; cases: number; usage: number }> {
  const remittances = await admin.query<{ count: number }>(`SELECT count(*)::int AS count FROM app.remittances`);
  const cases = await admin.query<{ count: number }>(`SELECT count(*)::int AS count FROM app.compliance_cases`);
  const usage = await admin.query<{ count: number }>(`SELECT count(*)::int AS count FROM app.sender_usage_entries`);
  return {
    remittances: remittances.rows[0]?.count ?? 0,
    cases: cases.rows[0]?.count ?? 0,
    usage: usage.rows[0]?.count ?? 0,
  };
}
