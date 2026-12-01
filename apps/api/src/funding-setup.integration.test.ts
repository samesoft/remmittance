import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "funding-setup-secret";

const tenant = "c4111111-1111-4111-8111-111111111010";
const branch = "c4111111-1111-4111-8111-111111111011";
const makerUser = "c4111111-1111-4111-8111-111111111101";
const makerAuth = "c4111111-1111-4111-8111-111111111102";
const checkerUser = "c4111111-1111-4111-8111-111111111103";
const checkerAuth = "c4111111-1111-4111-8111-111111111104";
const adminUser = "c4111111-1111-4111-8111-111111111105";
const adminAuth = "c4111111-1111-4111-8111-111111111106";
const mainUser = "c4111111-1111-4111-8111-111111111201";
const mainAuth = "c4111111-1111-4111-8111-111111111202";
const mainMembership = "c4111111-1111-4111-8111-111111111203";
const branchUser = "c4111111-1111-4111-8111-111111111301";
const branchAuth = "c4111111-1111-4111-8111-111111111302";
const branchMembership = "c4111111-1111-4111-8111-111111111303";
const operatorUser = "c4111111-1111-4111-8111-111111111401";
const operatorAuth = "c4111111-1111-4111-8111-111111111402";
const operatorMembership = "c4111111-1111-4111-8111-111111111403";
const sender = "c4111111-1111-4111-8111-111111111501";
const receiver = "c4111111-1111-4111-8111-111111111502";
const within = "c4111111-1111-4111-8111-111111111601";
const over = "c4111111-1111-4111-8111-111111111602";
const extra = "c4111111-1111-4111-8111-111111111603";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("setup funding uses the ledger and stops at the operator cap", { skip }, async () => {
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
    finance: database.finance,
    controls: database.controls,
    funding: database.funding,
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
         'Same Soft Remit Ltd', 'desk@example.com', '+15551001000', '10 Harbor Street', 'Boston', 'US', 'UTC', 'USD'
       )`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name, legal_name, status)
       VALUES ($1, 'harbor-fund', 'Harbor Fund', 'Harbor Fund LLC', 'ACTIVE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name, status)
       VALUES ($1, $2, 'market', 'Market', 'ACTIVE')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Maker'),
         ($3, $4, 'Checker'),
         ($5, $6, 'Platform admin'),
         ($7, $8, 'Main admin'),
         ($9, $10, 'Branch admin'),
         ($11, $12, 'Operator')`,
      [
        makerUser, makerAuth, checkerUser, checkerAuth, adminUser, adminAuth,
        mainUser, mainAuth, branchUser, branchAuth, operatorUser, operatorAuth,
      ],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES
         ($1, 'PLATFORM_FINANCE'),
         ($2, 'PLATFORM_FINANCE'),
         ($3, 'PLATFORM_ADMIN')`,
      [makerUser, checkerUser, adminUser],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $2, $3, $4, 'MAIN_AGENT_ADMIN'),
         ($5, $2, $3, $6, 'SUB_AGENT_ADMIN'),
         ($7, $2, $3, $8, 'OPERATOR')`,
      [mainMembership, tenant, branch, mainUser, branchMembership, branchUser, operatorMembership, operatorUser],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $3, 'FUND-S', 'Ada', 'Sender'),
         ($2, $3, 'FUND-R', 'Bea', 'Receiver')`,
      [sender, receiver, tenant],
    );
    for (const [id, reference, amount] of [
      [within, "FUND-200", 20000],
      [over, "FUND-201", 20100],
      [extra, "FUND-1", 100],
    ] as const) {
      await admin.query(
        `INSERT INTO app.remittances (
           id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
           source_amount_minor, fee_minor, total_debit_minor, currency_code, status
         ) VALUES ($1, $2, $3, $4, $5, $6, 0, $6, 'USD', 'DRAFT')`,
        [id, tenant, reference, sender, receiver, amount],
      );
    }

    const maker = await sign(makerAuth);
    const checker = await sign(checkerAuth);
    const platformAdmin = await sign(adminAuth);
    const mainAdmin = await sign(mainAuth);
    const branchAdmin = await sign(branchAuth);
    const operator = await sign(operatorAuth);

    const before = await app.inject({
      method: "GET",
      url: `/main-agents/${tenant}/funding`,
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(before.statusCode, 200);
    const beforeBody = before.json() as {
      figures: { prepaidMinor: string; mainAvailableMinor: string; approvedCreditMinor: string };
      readiness: { fundingAvailable: boolean; branchActiveAndCapConfigured: boolean; operatorMembershipActive: boolean };
    };
    assert.equal(beforeBody.figures.prepaidMinor, "0");
    assert.equal(beforeBody.figures.mainAvailableMinor, "0");
    assert.equal(beforeBody.figures.approvedCreditMinor, "0");
    assert.equal(beforeBody.readiness.fundingAvailable, false);
    assert.equal(beforeBody.readiness.branchActiveAndCapConfigured, false);
    assert.equal(beforeBody.readiness.operatorMembershipActive, true);

    const unfunded = await app.inject({
      method: "POST",
      url: `/remittances/${within}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-unfunded" },
    });
    assert.equal(unfunded.statusCode, 409);

    const deniedCredit = await app.inject({
      method: "PUT",
      url: `/main-agents/${tenant}/funding-facility`,
      headers: { authorization: `Bearer ${platformAdmin}` },
      payload: { amountMinor: 100000, currencyCode: "USD" },
    });
    assert.equal(deniedCredit.statusCode, 403);
    const deniedDeposit = await app.inject({
      method: "POST",
      url: "/adjustments",
      headers: { authorization: `Bearer ${mainAdmin}`, "idempotency-key": "fund-deposit-denied" },
      payload: {
        mainAgentId: tenant,
        kind: "PREPAID_TOPUP",
        amountMinor: 100000,
        currencyCode: "USD",
        reference: "RCPT-1000",
      },
    });
    assert.equal(deniedDeposit.statusCode, 403);

    const proposed = await app.inject({
      method: "POST",
      url: "/adjustments",
      headers: { authorization: `Bearer ${maker}`, "idempotency-key": "fund-deposit-1000" },
      payload: {
        mainAgentId: tenant,
        kind: "PREPAID_TOPUP",
        amountMinor: 100000,
        currencyCode: "USD",
        reference: "RCPT-1000",
      },
    });
    assert.equal(proposed.statusCode, 200);
    const proposal = proposed.json() as { id: string; status: string; reference: string };
    assert.equal(proposal.status, "PROPOSED");
    assert.equal(proposal.reference, "RCPT-1000");
    const journalsAfterProposal = await admin.query(
      "SELECT count(*)::int AS count FROM app.journal_entries WHERE main_agent_id = $1",
      [tenant],
    );
    assert.equal(journalsAfterProposal.rows[0].count, 0);

    const selfApproval = await app.inject({
      method: "POST",
      url: `/adjustments/${proposal.id}/approval`,
      headers: { authorization: `Bearer ${maker}` },
    });
    assert.equal(selfApproval.statusCode, 403);

    const approved = await app.inject({
      method: "POST",
      url: `/adjustments/${proposal.id}/approval`,
      headers: { authorization: `Bearer ${checker}` },
    });
    assert.equal(approved.statusCode, 200);
    assert.equal((approved.json() as { status: string }).status, "POSTED");
    const posted = await admin.query(
      `SELECT a.kind AS account, l.debit_minor::text AS debit, l.credit_minor::text AS credit
       FROM app.journal_lines l
       JOIN app.journal_entries e ON e.id = l.journal_entry_id
       JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
       WHERE e.main_agent_id = $1 AND e.kind = 'PREPAID_TOPUP'
       ORDER BY a.kind::text`,
      [tenant],
    );
    assert.deepEqual(
      posted.rows.map((row) => [row.account, row.debit, row.credit]),
      [
        ["CLEARING", "0", "100000"],
        ["PREPAID", "100000", "0"],
      ],
    );
    const facilities = await admin.query(
      "SELECT count(*)::int AS count FROM app.funding_facilities WHERE main_agent_id = $1",
      [tenant],
    );
    assert.equal(facilities.rows[0].count, 0);

    const uncapped = await app.inject({
      method: "POST",
      url: `/remittances/${within}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-uncapped" },
    });
    assert.equal(uncapped.statusCode, 409);

    const branchCap = await app.inject({
      method: "PUT",
      url: `/sub-agents/${branch}/limit`,
      headers: { authorization: `Bearer ${mainAdmin}` },
      payload: { amountMinor: 50000, currencyCode: "USD" },
    });
    assert.equal(branchCap.statusCode, 200);
    const branchView = await app.inject({
      method: "GET",
      url: `/sub-agents/${branch}/funding`,
      headers: { authorization: `Bearer ${mainAdmin}` },
    });
    assert.equal(branchView.statusCode, 200);
    const branchFigures = (branchView.json() as { figures: { branchCapMinor: string; branchHeadroomMinor: string; branchCapConfigured: boolean } }).figures;
    assert.equal(branchFigures.branchCapConfigured, true);
    assert.equal(branchFigures.branchCapMinor, "50000");
    assert.equal(branchFigures.branchHeadroomMinor, "50000");

    const zeroCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchAdmin}` },
      payload: { amountMinor: 0, currencyCode: "USD" },
    });
    assert.equal(zeroCap.statusCode, 200);
    const zeroSpend = await app.inject({
      method: "POST",
      url: `/remittances/${extra}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-zero" },
    });
    assert.equal(zeroSpend.statusCode, 409);

    const operatorCap = await app.inject({
      method: "PUT",
      url: `/memberships/${operatorMembership}/operator-limit`,
      headers: { authorization: `Bearer ${branchAdmin}` },
      payload: { amountMinor: 20000, currencyCode: "USD" },
    });
    assert.equal(operatorCap.statusCode, 200);
    const tooMuch = await app.inject({
      method: "POST",
      url: `/remittances/${over}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-over" },
    });
    assert.equal(tooMuch.statusCode, 409);
    const reserved = await app.inject({
      method: "POST",
      url: `/remittances/${within}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-within" },
    });
    assert.equal(reserved.statusCode, 200);
    const position = reserved.json() as { openHoldsMinor: string; operatorHeadroomMinor: string; prepaidMinor: string };
    assert.equal(position.openHoldsMinor, "20000");
    assert.equal(position.operatorHeadroomMinor, "0");
    assert.equal(position.prepaidMinor, "100000");
    const another = await app.inject({
      method: "POST",
      url: `/remittances/${extra}/reservation`,
      headers: { authorization: `Bearer ${operator}`, "idempotency-key": "fund-extra" },
    });
    assert.equal(another.statusCode, 409);
    const holdJournals = await admin.query(
      "SELECT count(*)::int AS count FROM app.journal_entries WHERE main_agent_id = $1 AND kind <> 'PREPAID_TOPUP'",
      [tenant],
    );
    assert.equal(holdJournals.rows[0].count, 0);

    const ready = await app.inject({
      method: "GET",
      url: `/main-agents/${tenant}/funding`,
      headers: { authorization: `Bearer ${platformAdmin}` },
    });
    assert.equal(ready.statusCode, 200);
    const readiness = (ready.json() as { readiness: Record<string, boolean> }).readiness;
    assert.equal(readiness.companyProfileSaved, true);
    assert.equal(readiness.mainAgentActive, true);
    assert.equal(readiness.mainAdminAccepted, true);
    assert.equal(readiness.fundingAvailable, true);
    assert.equal(readiness.branchActiveAndCapConfigured, true);
    assert.equal(readiness.operatorMembershipActive, true);
  } finally {
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
