import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "control-integration-secret";

const tenant = "a8111111-1111-4111-8111-111111111111";
const branch = "a8111111-1111-4111-8111-111111111201";
const makerUser = "a8111111-1111-4111-8111-111111111011";
const makerAuth = "a8111111-1111-4111-8111-111111111012";
const checkerUser = "a8111111-1111-4111-8111-111111111021";
const checkerAuth = "a8111111-1111-4111-8111-111111111022";
const operatorUser = "a8111111-1111-4111-8111-111111111031";
const operatorAuth = "a8111111-1111-4111-8111-111111111032";
const operatorMembership = "a8111111-1111-4111-8111-111111111033";
const customer = "a8111111-1111-4111-8111-111111111301";
const documentId = "a8111111-1111-4111-8111-111111111401";
const outboxId = "a8111111-1111-4111-8111-111111111501";
const remitId = "a8111111-1111-4111-8111-111111111601";
const holdId = "a8111111-1111-4111-8111-111111111701";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("reconciliation, monitoring, and maker-checker", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    finance: database.finance,
    controls: database.controls,
  });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'harbor-controls', 'Harbor')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'market', 'Market')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Maker'), ($3, $4, 'Checker'), ($5, $6, 'Operator')`,
      [makerUser, makerAuth, checkerUser, checkerAuth, operatorUser, operatorAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role)
       VALUES ($1, $2, $3, $4, 'OPERATOR')`,
      [operatorMembership, tenant, branch, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE'), ($2, 'PLATFORM_FINANCE')`,
      [makerUser, checkerUser],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name)
       VALUES ($1, $2, 'CUS-CONTROL', 'Mina', 'Control')`,
      [customer, tenant],
    );

    const maker = await sign(makerAuth);
    const checker = await sign(checkerAuth);
    const operator = await sign(operatorAuth);
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    const seeded = await app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "seed-top-up" },
      payload: { amountMinor: 100000, currencyCode: "USD" },
    });
    assert.equal(seeded.statusCode, 200, seeded.body);

    const proposed = await app.inject({
      method: "POST",
      url: "/adjustments",
      headers: { ...auth(maker), "idempotency-key": "propose-5000" },
      payload: { mainAgentId: tenant, kind: "PREPAID_TOPUP", amountMinor: 5000, currencyCode: "USD" },
    });
    assert.equal(proposed.statusCode, 200, proposed.body);
    const proposal = proposed.json() as { id: string; status: string };
    assert.equal(proposal.status, "PROPOSED");
    const listed = await app.inject({ method: "GET", url: "/adjustments", headers: auth(checker) });
    assert.equal(listed.statusCode, 200, listed.body);
    const listedRows = listed.json() as Array<{ createdAt?: string; currencyCode?: string | null }>;
    assert.equal(listedRows.length, 1);
    assert.equal(typeof listedRows[0]?.createdAt, "string");
    assert.equal(listedRows[0]?.currencyCode, "USD");

    const selfApproval = await app.inject({
      method: "POST",
      url: `/adjustments/${proposal.id}/approval`,
      headers: auth(maker),
    });
    assert.equal(selfApproval.statusCode, 403, selfApproval.body);

    const journalsBefore = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`,
    );
    assert.equal(journalsBefore.rows[0]?.count, 1);

    const approved = await app.inject({
      method: "POST",
      url: `/adjustments/${proposal.id}/approval`,
      headers: auth(checker),
    });
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal((approved.json() as { status: string }).status, "POSTED");

    const replay = await app.inject({
      method: "POST",
      url: `/adjustments/${proposal.id}/approval`,
      headers: auth(checker),
    });
    assert.equal(replay.statusCode, 200, replay.body);
    const journalsAfter = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`,
    );
    assert.equal(journalsAfter.rows[0]?.count, 2);
    const prepaid = await admin.query<{ net: string }>(
      `SELECT COALESCE(SUM(l.debit_minor - l.credit_minor), 0)::text AS net
       FROM app.journal_lines l
       JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
       WHERE a.kind = 'PREPAID' AND l.main_agent_id = $1`,
      [tenant],
    );
    assert.equal(prepaid.rows[0]?.net, "105000");

    const books = await app.inject({
      method: "GET",
      url: "/reconciliation/books",
      headers: auth(checker),
    });
    assert.equal(books.statusCode, 200, books.body);
    assert.equal((books.json() as { findingCount: number }).findingCount, 0);

    const denied = await app.inject({
      method: "GET",
      url: "/reconciliation/books",
      headers: auth(operator),
    });
    assert.equal(denied.statusCode, 403, denied.body);
    const deniedList = await app.inject({
      method: "GET",
      url: "/adjustments",
      headers: auth(operator),
    });
    assert.equal(deniedList.statusCode, 403, deniedList.body);

    await admin.query(
      `INSERT INTO app.customer_documents (
         id, main_agent_id, customer_id, document_type, issuing_country, object_key,
         storage_bucket, file_name, content_type, byte_size, bytes_received, scan_status,
         review_status, actor_user_id
       ) VALUES (
         $1, $2, $3, 'PASSPORT', 'US', 'a8111111111141118111111111111801',
         'quarantine', 'document.png', 'image/png', 8, true, 'REJECTED', 'UNREVIEWED', $4
       )`,
      [documentId, tenant, customer, makerUser],
    );
    await admin.query(
      `INSERT INTO app.outbox_events (id, main_agent_id, event_type, payload, status)
       VALUES ($1, $2, 'payout.submit', '{}'::jsonb, 'FAILED')`,
      [outboxId, tenant],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status, actor_user_id
       ) VALUES ($1, $2, 'TRF-CONTROLHOLD', $3, $3, 1000, 0, 1000, 'USD', 'DRAFT', $4)`,
      [remitId, tenant, customer, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.funding_holds (
         id, main_agent_id, sub_agent_id, membership_id, remittance_id, currency_code,
         amount_minor, status, placed_at
       ) VALUES ($1, $2, $3, $4, $5, 'USD', 1000, 'OPEN', clock_timestamp() - interval '2 hours')`,
      [holdId, tenant, branch, operatorMembership, remitId],
    );

    const signals = await app.inject({
      method: "GET",
      url: "/monitoring/signals?olderThan=15 minutes",
      headers: auth(checker),
    });
    assert.equal(signals.statusCode, 200, signals.body);
    const body = signals.json() as {
      stuckHolds: string[];
      failedScans: string[];
      outboxFailures: string[];
      unresolvedSubmissions: string[];
    };
    assert.ok(body.stuckHolds.includes(holdId));
    assert.ok(body.failedScans.includes(documentId));
    assert.ok(body.outboxFailures.includes(outboxId));
    assert.equal(body.unresolvedSubmissions.length, 0);

    const stillClean = await app.inject({
      method: "GET",
      url: "/reconciliation/books",
      headers: auth(checker),
    });
    assert.equal((stillClean.json() as { findingCount: number }).findingCount, 0, stillClean.body);

    await admin.query("BEGIN");
    await admin.query("SET ROLE app_runtime");
    const blocked = await admin
      .query(
        `INSERT INTO app.financial_adjustments (
           main_agent_id, kind, amount_minor, currency_code, status, proposed_by, idempotency_key
         ) VALUES ($1, 'PREPAID_TOPUP', 1, 'USD', 'PROPOSED', $2, 'runtime-insert')`,
        [tenant, makerUser],
      )
      .then(
        () => "inserted",
        (error: { code?: string }) => error.code ?? "error",
      );
    await admin.query("ROLLBACK");
    assert.equal(blocked, "42501");
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await admin.end();
    await database.disconnect();
    await app.close();
  }
});
