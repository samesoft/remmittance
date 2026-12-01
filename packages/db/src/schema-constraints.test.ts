import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString
  ? false
  : "SCHEMA_TEST_DATABASE_URL is not set";

type SqlError = {
  code?: string;
  constraint?: string;
};

async function withRollback(
  run: (query: pg.PoolClient["query"]) => Promise<void>,
): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    try {
      await run(client.query.bind(client));
    } finally {
      await client.query("ROLLBACK");
    }
  } finally {
    await client.end();
  }
}

async function expectSqlState(
  statements: Array<{ text: string; values?: unknown[] }>,
  accepted: string[],
): Promise<SqlError> {
  let caught: SqlError | undefined;
  await withRollback(async (query) => {
    try {
      for (const statement of statements) {
        await query(statement.text, statement.values);
      }
      assert.fail(`expected SQLSTATE ${accepted.join(" or ")}`);
    } catch (error) {
      if (error instanceof assert.AssertionError) {
        throw error;
      }
      caught = error as SqlError;
      assert.equal(accepted.includes(caught.code ?? ""), true);
    }
  });
  return caught ?? {};
}

const usd = {
  text: `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
         VALUES ('USD', 2, true)
         ON CONFLICT (code) DO NOTHING`,
};

test("cross-tenant remittance parties are rejected", { skip }, async () => {
  const tenantA = "a1111111-1111-4111-8111-111111111111";
  const tenantB = "a2222222-2222-4222-8222-222222222222";
  const sender = "a1111111-1111-4111-8111-111111111501";
  const receiver = "a2222222-2222-4222-8222-222222222501";
  const caught = await expectSqlState(
    [
      usd,
      {
        text: `INSERT INTO app.main_agents (id, code, name) VALUES
               ($1, 'proof-a', 'Proof A'), ($2, 'proof-b', 'Proof B')`,
        values: [tenantA, tenantB],
      },
      {
        text: `INSERT INTO app.customers
                 (id, main_agent_id, customer_reference, given_name, family_name)
               VALUES
                 ($1, $2, 'PA-1', 'Ada', 'Proof'),
                 ($3, $4, 'PB-1', 'Bea', 'Proof')`,
        values: [sender, tenantA, receiver, tenantB],
      },
      {
        text: `INSERT INTO app.remittances (
                 id, main_agent_id, transfer_reference,
                 sender_customer_id, receiver_customer_id,
                 source_amount_minor, fee_minor, total_debit_minor,
                 currency_code, status
               ) VALUES (
                 'a1111111-1111-4111-8111-111111111901', $1, 'PROOF-X',
                 $2, $3, 100, 0, 100, 'USD', 'DRAFT'
               )`,
        values: [tenantA, sender, receiver],
      },
    ],
    ["23503"],
  );
  assert.equal(typeof caught.code, "string");
});

test("mismatched operator and branch references are rejected", { skip }, async () => {
  const tenant = "b1111111-1111-4111-8111-111111111111";
  const branchA = "b1111111-1111-4111-8111-111111111201";
  const branchB = "b1111111-1111-4111-8111-111111111202";
  const user = "b1111111-1111-4111-8111-111111111301";
  const membership = "b1111111-1111-4111-8111-111111111401";
  const sender = "b1111111-1111-4111-8111-111111111501";
  const receiver = "b1111111-1111-4111-8111-111111111502";
  const remittance = "b1111111-1111-4111-8111-111111111901";
  await expectSqlState(
    [
      usd,
      {
        text: `INSERT INTO app.main_agents (id, code, name)
               VALUES ($1, 'proof-branch', 'Proof Branch')`,
        values: [tenant],
      },
      {
        text: `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
               ($1, $3, 'desk-a', 'Desk A'),
               ($2, $3, 'desk-b', 'Desk B')`,
        values: [branchA, branchB, tenant],
      },
      {
        text: `INSERT INTO app.app_users (id, auth_user_id, display_name)
               VALUES ($1, 'b1111111-1111-4111-8111-111111111311', 'Operator Proof')`,
        values: [user],
      },
      {
        text: `INSERT INTO app.memberships
                 (id, main_agent_id, sub_agent_id, app_user_id, role)
               VALUES ($1, $2, $3, $4, 'OPERATOR')`,
        values: [membership, tenant, branchA, user],
      },
      {
        text: `INSERT INTO app.customers
                 (id, main_agent_id, customer_reference, given_name, family_name)
               VALUES
                 ($1, $3, 'S-1', 'Sam', 'Sender'),
                 ($2, $3, 'R-1', 'Ren', 'Receiver')`,
        values: [sender, receiver, tenant],
      },
      {
        text: `INSERT INTO app.remittances (
                 id, main_agent_id, transfer_reference,
                 sender_customer_id, receiver_customer_id,
                 source_amount_minor, fee_minor, total_debit_minor,
                 currency_code, status
               ) VALUES ($1, $2, 'PROOF-B', $3, $4, 100, 0, 100, 'USD', 'DRAFT')`,
        values: [remittance, tenant, sender, receiver],
      },
      {
        text: `INSERT INTO app.remittance_agent_participations (
                 id, main_agent_id, remittance_id, membership_id, sub_agent_id,
                 side, served_at
               ) VALUES (
                 'b1111111-1111-4111-8111-111111111801',
                 $1, $2, $3, $4, 'SEND', now()
               )`,
        values: [tenant, remittance, membership, branchB],
      },
    ],
    ["23503"],
  );
});

test("two active contact numbers for one customer are rejected", { skip }, async () => {
  const tenant = "c1111111-1111-4111-8111-111111111111";
  const customer = "c1111111-1111-4111-8111-111111111501";
  const actor = "c1111111-1111-4111-8111-111111111301";
  const caught = await expectSqlState(
    [
      {
        text: `INSERT INTO app.main_agents (id, code, name)
               VALUES ($1, 'proof-mobile', 'Proof Mobile')`,
        values: [tenant],
      },
      {
        text: `INSERT INTO app.app_users (id, auth_user_id, display_name)
               VALUES ($1, 'c1111111-1111-4111-8111-111111111311', 'Mobile Actor')`,
        values: [actor],
      },
      {
        text: `INSERT INTO app.customers
                 (id, main_agent_id, customer_reference, given_name, family_name)
               VALUES ($1, $2, 'MOB-1', 'Mia', 'Contact')`,
        values: [customer, tenant],
      },
      {
        text: `INSERT INTO app.customer_mobile_assignments (
                 id, main_agent_id, customer_id, e164, assigned_at,
                 is_active_contact, actor_user_id
               ) VALUES
                 ('c1111111-1111-4111-8111-111111111701', $1, $2, '+15550001001', now(), true, $3),
                 ('c1111111-1111-4111-8111-111111111702', $1, $2, '+15550001002', now(), true, $3)`,
        values: [tenant, customer, actor],
      },
    ],
    ["23505"],
  );
  assert.equal(caught.constraint, "customer_mobile_one_active_contact");
});

test("two current owners of one number are rejected", { skip }, async () => {
  const tenant = "d1111111-1111-4111-8111-111111111111";
  const first = "d1111111-1111-4111-8111-111111111501";
  const second = "d1111111-1111-4111-8111-111111111502";
  const actor = "d1111111-1111-4111-8111-111111111301";
  const caught = await expectSqlState(
    [
      {
        text: `INSERT INTO app.main_agents (id, code, name)
               VALUES ($1, 'proof-owner', 'Proof Owner')`,
        values: [tenant],
      },
      {
        text: `INSERT INTO app.app_users (id, auth_user_id, display_name)
               VALUES ($1, 'd1111111-1111-4111-8111-111111111311', 'Owner Actor')`,
        values: [actor],
      },
      {
        text: `INSERT INTO app.customers
                 (id, main_agent_id, customer_reference, given_name, family_name)
               VALUES
                 ($1, $3, 'OWN-1', 'Owen', 'First'),
                 ($2, $3, 'OWN-2', 'Olive', 'Second')`,
        values: [first, second, tenant],
      },
      {
        text: `INSERT INTO app.customer_mobile_assignments (
                 id, main_agent_id, customer_id, e164, assigned_at,
                 is_active_contact, actor_user_id
               ) VALUES (
                 'd1111111-1111-4111-8111-111111111701',
                 $1, $2, '+15550001999', timestamptz '2026-01-01', false, $3
               )`,
        values: [tenant, first, actor],
      },
      {
        text: `INSERT INTO app.customer_mobile_assignments (
                 id, main_agent_id, customer_id, e164, assigned_at,
                 is_active_contact, actor_user_id
               ) VALUES (
                 'd1111111-1111-4111-8111-111111111702',
                 $1, $2, '+15550001999', timestamptz '2026-02-01', true, $3
               )`,
        values: [tenant, second, actor],
      },
    ],
    ["23505", "23P01"],
  );
  assert.equal(
    caught.constraint === "customer_mobile_one_current_owner" ||
      caught.constraint === "customer_mobile_no_overlapping_owner",
    true,
  );
});

test("a duplicate branch code in one main agent is rejected", { skip }, async () => {
  const tenant = "f1111111-1111-4111-8111-111111111111";
  const caught = await expectSqlState(
    [
      {
        text: `INSERT INTO app.main_agents (id, code, name)
               VALUES ($1, 'proof-dup', 'Proof Duplicate')`,
        values: [tenant],
      },
      {
        text: `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
               ('f1111111-1111-4111-8111-111111111201', $1, 'desk', 'Desk One'),
               ('f1111111-1111-4111-8111-111111111202', $1, 'desk', 'Desk Two')`,
        values: [tenant],
      },
    ],
    ["23505"],
  );
  assert.equal(caught.constraint, "sub_agents_main_agent_id_code_key");
});

test("the same branch code is allowed under another main agent", { skip }, async () => {
  await withRollback(async (query) => {
    await query(
      `INSERT INTO app.main_agents (id, code, name) VALUES
         ('f2111111-1111-4111-8111-111111111111', 'proof-shared-a', 'Proof Shared A'),
         ('f2222222-2222-4222-8222-222222222222', 'proof-shared-b', 'Proof Shared B')`,
    );
    await query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
         ('f2111111-1111-4111-8111-111111111201', 'f2111111-1111-4111-8111-111111111111', 'desk', 'Desk A'),
         ('f2222222-2222-4222-8222-222222222201', 'f2222222-2222-4222-8222-222222222222', 'desk', 'Desk B')`,
    );
    const result = await query(
      `SELECT count(*)::int AS count FROM app.sub_agents WHERE code = 'desk' AND name LIKE 'Desk %'`,
    );
    assert.equal(result.rows[0].count, 2);
  });
});

test("a membership cannot use a branch from another main agent", { skip }, async () => {
  const caught = await expectSqlState(
    [
      {
        text: `INSERT INTO app.main_agents (id, code, name) VALUES
               ('f3111111-1111-4111-8111-111111111111', 'proof-scope-a', 'Proof Scope A'),
               ('f3222222-2222-4222-8222-222222222222', 'proof-scope-b', 'Proof Scope B')`,
      },
      {
        text: `INSERT INTO app.sub_agents (id, main_agent_id, code, name)
               VALUES (
                 'f3222222-2222-4222-8222-222222222201',
                 'f3222222-2222-4222-8222-222222222222',
                 'foreign',
                 'Foreign Desk'
               )`,
      },
      {
        text: `INSERT INTO app.app_users (id, auth_user_id, display_name)
               VALUES (
                 'f3111111-1111-4111-8111-111111111301',
                 'f3111111-1111-4111-8111-111111111311',
                 'Scope Operator'
               )`,
      },
      {
        text: `INSERT INTO app.memberships
                 (id, main_agent_id, sub_agent_id, app_user_id, role)
               VALUES (
                 'f3111111-1111-4111-8111-111111111401',
                 'f3111111-1111-4111-8111-111111111111',
                 'f3222222-2222-4222-8222-222222222201',
                 'f3111111-1111-4111-8111-111111111301',
                 'OPERATOR'
               )`,
      },
    ],
    ["23503"],
  );
  assert.equal(caught.constraint, "memberships_sub_agent_id_main_agent_id_fkey");
});

test("a branch cannot move to another main agent", { skip }, async () => {
  const caught = await expectSqlState(
    [
      {
        text: `INSERT INTO app.main_agents (id, code, name) VALUES
               ('f4111111-1111-4111-8111-111111111111', 'proof-move-a', 'Proof Move A'),
               ('f4222222-2222-4222-8222-222222222222', 'proof-move-b', 'Proof Move B')`,
      },
      {
        text: `INSERT INTO app.sub_agents (id, main_agent_id, code, name)
               VALUES (
                 'f4111111-1111-4111-8111-111111111201',
                 'f4111111-1111-4111-8111-111111111111',
                 'stay',
                 'Stay Desk'
               )`,
      },
      {
        text: `UPDATE app.sub_agents
               SET main_agent_id = 'f4222222-2222-4222-8222-222222222222'
               WHERE id = 'f4111111-1111-4111-8111-111111111201'`,
      },
    ],
    ["23514"],
  );
  assert.equal(typeof caught.code, "string");
});

test("the runtime role cannot insert a platform grant", { skip }, async () => {
  await expectSqlState(
    [
      {
        text: `INSERT INTO app.app_users (id, auth_user_id, display_name)
               VALUES (
                 'e1111111-1111-4111-8111-111111111301',
                 'e1111111-1111-4111-8111-111111111311',
                 'Runtime Proof'
               )`,
      },
      { text: "SET LOCAL ROLE app_runtime" },
      {
        text: `INSERT INTO app.platform_grants (id, app_user_id, role)
               VALUES (
                 'e1111111-1111-4111-8111-111111111901',
                 'e1111111-1111-4111-8111-111111111301',
                 'PLATFORM_FINANCE'
               )`,
      },
    ],
    ["42501"],
  );
});
