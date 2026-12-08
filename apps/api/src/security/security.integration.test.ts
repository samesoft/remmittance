import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "../authenticate";
import { createScriptedPayoutProvider, signCallback } from "../payout-provider";
import { createFixedScanner, createUnavailableScanner } from "../scanner";
import { buildApp } from "../server";
import { createPrivateMemoryStorage } from "../storage";
import {
  aminaAuth,
  aminaMembership,
  aminaUser,
  bashirAuth,
  bashirUser,
  branch,
  branchAdminAuth,
  callbackSecret,
  caraAuth,
  danaAuth,
  danielAuth,
  disabledAuth,
  disabledMembership,
  foreignCustomer,
  foreignReviewerAuth,
  mainAdminAuth,
  makerAuth,
  makerUser,
  maria,
  nora,
  png,
  reviewerAuth,
  secret,
  seedSecurityWorld,
  tenant,
} from "./fixtures";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
if (!connectionString) {
  throw new Error("SCHEMA_TEST_DATABASE_URL is required; security tests must not skip");
}

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

async function openWorld(scanner: "clean" | "unavailable" = "clean") {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString, { restrictToRuntimeRole: true });
  const storage = createPrivateMemoryStorage();
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    authorization: database.authorization,
    customers: database.customers,
    finance: database.finance,
    controls: database.controls,
    documents: database.documents,
    storage,
    scanner: scanner === "clean" ? createFixedScanner("clean") : createUnavailableScanner(),
    transfers: database.transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret,
    fakeVerifierEnabled: true,
  });
  await seedSecurityWorld(admin);
  return {
    admin,
    database,
    app,
    storage,
    async close() {
      await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
      await app.close();
      await database.disconnect();
      await admin.end();
    },
  };
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

async function count(admin: pg.Client, sql: string, values: unknown[] = []): Promise<number> {
  const result = await admin.query<{ count: number }>(sql, values);
  return result.rows[0]?.count ?? 0;
}

test("Maria history, totals, export, and receipt stay with the handling operator", async () => {
  const world = await openWorld();
  try {
    const amina = await sign(aminaAuth);
    const bashir = await sign(bashirAuth);
    const maker = await sign(makerAuth);
    const topped = await world.app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "security-top-up" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    });
    assert.equal(topped.statusCode, 200, topped.body);

    async function serve(token: string, customerReference?: string): Promise<{ customerId: string; customerReference: string }> {
      const session = await world.app.inject({
        method: "POST",
        url: "/customer-verification-sessions",
        headers: auth(token),
        payload: { purpose: "SEND", e164: "+15551230009", givenName: "Maria", familyName: "Santos" },
      });
      assert.equal(session.statusCode, 201, session.body);
      const decision = customerReference
        ? { decision: "reuse", customerReference }
        : { decision: "create" };
      const approved = await world.app.inject({
        method: "POST",
        url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
        headers: auth(token),
        payload: decision,
      });
      assert.equal(approved.statusCode, 200, approved.body);
      const body = approved.json() as { customerId: string; customerReference: string };
      return body;
    }

    async function commit(
      token: string,
      senderId: string,
      amount: number,
      key: string,
    ): Promise<{ id: string; transferReference: string }> {
      const draft = await world.app.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...auth(token), "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: senderId, receiverCustomerId: nora, sourceAmountMinor: amount, feeMinor: 0 },
      });
      assert.equal(draft.statusCode, 200, draft.body);
      const id = (draft.json() as { id: string }).id;
      const reference = (draft.json() as { transferReference: string }).transferReference;
      const review = await world.app.inject({ method: "POST", url: `/transfers/${id}/review`, headers: auth(token) });
      assert.equal(review.statusCode, 200, review.body);
      const committed = await world.app.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...auth(token), "idempotency-key": `${key}-commit` },
      });
      assert.equal(committed.statusCode, 200, committed.body);
      return { id, transferReference: reference };
    }

    const created = await serve(amina);
    const aminaTransfer = await commit(amina, created.customerId, 10000, "amina");
    const participationsBeforePreview = await count(
      world.admin,
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations`,
    );
    const preview = await world.app.inject({
      method: "GET",
      url: `/transfers/${aminaTransfer.id}/draft`,
      headers: auth(bashir),
    });
    assert.equal(preview.statusCode, 404, preview.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.remittance_agent_participations`),
      participationsBeforePreview,
    );

    await serve(bashir, created.customerReference);
    const bashirTransfer = await commit(bashir, created.customerId, 25000, "bashir");
    const aminaHistory = await world.app.inject({
      method: "GET",
      url: `/customers/${created.customerId}/transfers`,
      headers: auth(amina),
    });
    assert.equal(aminaHistory.statusCode, 200, aminaHistory.body);
    const aminaPage = aminaHistory.json() as {
      count: number;
      totalSourceAmountMinor: number;
      transfers: Array<{ transferReference: string }>;
    };
    assert.equal(aminaPage.count, 1);
    assert.equal(aminaPage.totalSourceAmountMinor, 10000);
    assert.equal(aminaPage.transfers[0]?.transferReference, aminaTransfer.transferReference);
    assert.equal(JSON.stringify(aminaPage).includes(bashirTransfer.transferReference), false);
    assert.equal(JSON.stringify(aminaPage).includes("Bashir"), false);

    const exported = await world.app.inject({
      method: "GET",
      url: `/customers/${created.customerId}/transfers?format=csv`,
      headers: auth(amina),
    });
    assert.equal(exported.statusCode, 200, exported.body);
    assert.match(exported.body, /10000/);
    assert.equal(exported.body.includes("25000"), false);
    assert.equal(exported.body.includes(bashirTransfer.transferReference), false);

    const hiddenReceipt = await world.app.inject({
      method: "GET",
      url: `/transfers/${bashirTransfer.id}`,
      headers: auth(amina),
    });
    assert.equal(hiddenReceipt.statusCode, 404, hiddenReceipt.body);
    const ownReceipt = await world.app.inject({
      method: "GET",
      url: `/customers/${created.customerId}/transfers/${aminaTransfer.id}`,
      headers: auth(amina),
    });
    assert.equal(ownReceipt.statusCode, 200, ownReceipt.body);
    assert.equal((ownReceipt.json() as { sourceAmountMinor: number }).sourceAmountMinor, 10000);

    const bashirHistory = await world.app.inject({
      method: "GET",
      url: `/customers/${created.customerId}/transfers`,
      headers: auth(bashir),
    });
    assert.equal(bashirHistory.statusCode, 200, bashirHistory.body);
    const bashirPage = bashirHistory.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(bashirPage.count, 1);
    assert.equal(bashirPage.totalSourceAmountMinor, 25000);
  } finally {
    await world.close();
  }
});

test("tenant isolation, same-branch isolation, and role escalation do not write", async () => {
  const world = await openWorld();
  try {
    const amina = await sign(aminaAuth);
    const bashir = await sign(bashirAuth);
    const cara = await sign(caraAuth);
    const dana = await sign(danaAuth);
    const mainAdmin = await sign(mainAdminAuth);
    const branchAdmin = await sign(branchAdminAuth);
    const maker = await sign(makerAuth);
    await world.app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "iso-top-up" },
      payload: { amountMinor: 200000, currencyCode: "USD" },
    });
    const session = await world.app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(amina),
      payload: { purpose: "SEND", e164: "+15551230009", givenName: "Maria", familyName: "Santos" },
    });
    await world.app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
      headers: auth(amina),
      payload: { decision: "reuse", customerReference: "CUS-MARIA" },
    });
    const draft = await world.app.inject({
      method: "POST",
      url: "/transfers",
      headers: { ...auth(amina), "idempotency-key": "iso-draft" },
      payload: { senderCustomerId: maria, receiverCustomerId: nora, sourceAmountMinor: 4000, feeMinor: 0 },
    });
    const transferId = (draft.json() as { id: string }).id;
    await world.app.inject({ method: "POST", url: `/transfers/${transferId}/review`, headers: auth(amina) });
    await world.app.inject({
      method: "POST",
      url: `/transfers/${transferId}/commit`,
      headers: { ...auth(amina), "idempotency-key": "iso-commit" },
    });
    const before = await count(world.admin, `SELECT count(*)::int AS count FROM app.remittance_agent_participations`);

    const sameBranch = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(bashir),
    });
    assert.equal(sameBranch.statusCode, 404, sameBranch.body);
    const otherBranchRead = await world.app.inject({
      method: "GET",
      url: `/transfers/${transferId}`,
      headers: auth(cara),
    });
    assert.equal(otherBranchRead.statusCode, 404, otherBranchRead.body);
    const otherTenant = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}`,
      headers: auth(dana),
    });
    assert.equal(otherTenant.statusCode, 404, otherTenant.body);
    const foreignProfile = await world.app.inject({
      method: "GET",
      url: `/customers/${foreignCustomer}`,
      headers: auth(amina),
    });
    assert.equal(foreignProfile.statusCode, 404, foreignProfile.body);
    const impersonation = await world.app.inject({
      method: "GET",
      url: `/me/transfers?operatorId=${bashirUser}`,
      headers: auth(amina),
    });
    assert.equal(impersonation.statusCode, 403, impersonation.body);
    const customerFilter = await world.app.inject({
      method: "GET",
      url: `/me/transfers?customerId=${maria}`,
      headers: auth(mainAdmin),
    });
    assert.equal(customerFilter.statusCode, 403, customerFilter.body);
    const grant = await world.app.inject({
      method: "POST",
      url: "/platform-grants",
      headers: auth(amina),
      payload: { authUserId: aminaAuth, displayName: "Amina" },
    });
    assert.equal(grant.statusCode, 403, grant.body);
    const provision = await world.app.inject({
      method: "POST",
      url: "/main-agents",
      headers: auth(mainAdmin),
      payload: { code: "escalated", name: "Escalated" },
    });
    assert.equal(provision.statusCode, 403, provision.body);
    const cap = await world.app.inject({
      method: "PUT",
      url: `/memberships/${aminaMembership}/operator-limit`,
      headers: auth(mainAdmin),
      payload: { amountMinor: 1000, currencyCode: "USD" },
    });
    assert.equal(cap.statusCode, 403, cap.body);
    const branchCap = await world.app.inject({
      method: "PUT",
      url: `/sub-agents/${branch}/limit`,
      headers: auth(branchAdmin),
      payload: { amountMinor: 1000, currencyCode: "USD" },
    });
    assert.equal(branchCap.statusCode, 403, branchCap.body);
    const fakeFinance = await world.app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(amina), "idempotency-key": "role-claim" },
      payload: { amountMinor: 100, currencyCode: "USD" },
    });
    assert.equal(fakeFinance.statusCode, 403, fakeFinance.body);
    const allowedCap = await world.app.inject({
      method: "PUT",
      url: `/memberships/${aminaMembership}/operator-limit`,
      headers: auth(branchAdmin),
      payload: { amountMinor: 50000, currencyCode: "USD" },
    });
    assert.equal(allowedCap.statusCode, 200, allowedCap.body);
    assert.equal(before, await count(world.admin, `SELECT count(*)::int AS count FROM app.remittance_agent_participations`));
    assert.equal(await count(world.admin, `SELECT count(*)::int AS count FROM app.platform_grants`), 2);
    assert.equal(await count(world.admin, `SELECT count(*)::int AS count FROM app.main_agents`), 2);
  } finally {
    await world.close();
  }
});

test("reassigning a mobile number does not move identity, documents, or history", async () => {
  const world = await openWorld();
  try {
    const amina = await sign(aminaAuth);
    const daniel = await sign(danielAuth);
    const session = await world.app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(amina),
      payload: { purpose: "SEND", e164: "+15551230009", givenName: "Maria", familyName: "Santos" },
    });
    await world.app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
      headers: auth(amina),
      payload: { decision: "reuse", customerReference: "CUS-MARIA" },
    });
    const added = await world.app.inject({
      method: "POST",
      url: `/customers/${maria}/mobile-numbers`,
      headers: auth(amina),
      payload: { e164: "+15551230009", asActive: true },
    });
    assert.equal(added.statusCode, 200, added.body);
    const opened = await world.app.inject({
      method: "POST",
      url: `/customers/${maria}/documents`,
      headers: auth(amina),
      payload: {
        documentType: "PASSPORT",
        issuingCountry: "US",
        expiryDate: "2030-12-31",
        fileName: "document.png",
        contentType: "image/png",
        byteSize: png.length,
        documentNumber: "AB12CD5678",
      },
    });
    assert.equal(opened.statusCode, 200, opened.body);
    const upload = opened.json() as { uploadToken: string };
    const stored = await world.app.inject({
      method: "PUT",
      url: "/document-uploads",
      headers: { ...auth(amina), "content-type": "image/png", "upload-token": upload.uploadToken },
      payload: png,
    });
    assert.equal(stored.statusCode, 200, stored.body);
    const documentsBefore = await count(
      world.admin,
      `SELECT count(*)::int AS count FROM app.customer_documents WHERE customer_id = $1`,
      [maria],
    );

    const danielSession = await world.app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(daniel),
      payload: { purpose: "SEND", e164: "+15551230010", givenName: "Daniel", familyName: "Costa" },
    });
    const danielDecision = await world.app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(danielSession.json() as { id: string }).id}/fake-decision`,
      headers: auth(daniel),
      payload: { decision: "create" },
    });
    assert.equal(danielDecision.statusCode, 200, danielDecision.body);
    const danielCustomer = (danielDecision.json() as { customerId: string }).customerId;
    const moved = await world.app.inject({
      method: "POST",
      url: `/customers/${danielCustomer}/mobile-numbers/reassign`,
      headers: auth(daniel),
      payload: { e164: "+15551230009", asActive: true },
    });
    assert.equal(moved.statusCode, 200, moved.body);
    const mariaByDaniel = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}`,
      headers: auth(daniel),
    });
    assert.equal(mariaByDaniel.statusCode, 404, mariaByDaniel.body);
    const mariaHistory = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(daniel),
    });
    assert.equal(mariaHistory.statusCode, 404, mariaHistory.body);
    const file = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${(opened.json() as { documentId: string }).documentId}/file`,
      headers: auth(daniel),
    });
    assert.equal(file.statusCode, 404, file.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.customer_documents WHERE customer_id = $1`, [maria]),
      documentsBefore,
    );
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.customer_documents WHERE customer_id = $1`, [danielCustomer]),
      0,
    );
    const owner = await world.admin.query<{ customer_id: string }>(
      `SELECT customer_id FROM app.customer_mobile_assignments
       WHERE e164 = '+15551230009' AND ended_at IS NULL`,
    );
    assert.equal(owner.rows[0]?.customer_id, danielCustomer);
    const mariaStill = await world.app.inject({ method: "GET", url: `/customers/${maria}`, headers: auth(amina) });
    assert.equal(mariaStill.statusCode, 200, mariaStill.body);
  } finally {
    await world.close();
  }
});

test("document bytes stay private, quarantined files stay unreadable, and denials are not audited", async () => {
  const world = await openWorld("clean");
  const blocked = await openWorld("unavailable");
  try {
    const amina = await sign(aminaAuth);
    const reviewer = await sign(reviewerAuth);
    const foreign = await sign(foreignReviewerAuth);
    const session = await world.app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(amina),
      payload: { purpose: "SEND", e164: "+15551230011", givenName: "Maria", familyName: "Santos" },
    });
    await world.app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
      headers: auth(amina),
      payload: { decision: "reuse", customerReference: "CUS-MARIA" },
    });
    const opened = await world.app.inject({
      method: "POST",
      url: `/customers/${maria}/documents`,
      headers: auth(amina),
      payload: {
        documentType: "PASSPORT",
        issuingCountry: "US",
        expiryDate: "2030-12-31",
        fileName: "document.png",
        contentType: "image/png",
        byteSize: png.length,
        documentNumber: "AB12CD5678",
      },
    });
    assert.equal(opened.statusCode, 200, opened.body);
    const documentId = (opened.json() as { documentId: string }).documentId;
    assert.equal(JSON.stringify(opened.json()).includes("AB12CD5678"), false);
    const readsBefore = await count(
      world.admin,
      `SELECT count(*)::int AS count FROM app.audit_events WHERE action = 'document_read'`,
    );
    const operatorFile = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${documentId}/file`,
      headers: auth(amina),
    });
    assert.equal(operatorFile.statusCode, 404, operatorFile.body);
    const anonymous = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${documentId}/file`,
    });
    assert.equal(anonymous.statusCode, 401, anonymous.body);
    const otherTenant = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${documentId}/file`,
      headers: auth(foreign),
    });
    assert.equal(otherTenant.statusCode, 404, otherTenant.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.audit_events WHERE action = 'document_read'`),
      readsBefore,
    );

    const stored = await world.app.inject({
      method: "PUT",
      url: "/document-uploads",
      headers: {
        ...auth(amina),
        "content-type": "image/png",
        "upload-token": (opened.json() as { uploadToken: string }).uploadToken,
      },
      payload: png,
    });
    assert.equal(stored.statusCode, 200, stored.body);
    const reviewerFile = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(reviewerFile.statusCode, 200, reviewerFile.body);
    assert.equal(reviewerFile.headers["cache-control"], "no-store");
    assert.equal(reviewerFile.rawPayload.equals(png), true);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.audit_events WHERE action = 'document_read'`),
      readsBefore + 1,
    );

    const pendingOpen = await blocked.app.inject({
      method: "POST",
      url: `/customers/${maria}/documents`,
      headers: auth(amina),
      payload: {
        documentType: "PASSPORT",
        issuingCountry: "US",
        expiryDate: "2030-12-31",
        fileName: "document.png",
        contentType: "image/png",
        byteSize: png.length,
      },
    });
    assert.equal(pendingOpen.statusCode, 200, pendingOpen.body);
    const pendingId = (pendingOpen.json() as { documentId: string }).documentId;
    const pendingStore = await blocked.app.inject({
      method: "PUT",
      url: "/document-uploads",
      headers: {
        ...auth(amina),
        "content-type": "image/png",
        "upload-token": (pendingOpen.json() as { uploadToken: string }).uploadToken,
      },
      payload: png,
    });
    assert.equal(pendingStore.statusCode, 200, pendingStore.body);
    assert.equal((pendingStore.json() as { scanStatus: string }).scanStatus, "PENDING");
    const quarantined = await blocked.app.inject({
      method: "GET",
      url: `/customers/${maria}/documents/${pendingId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(quarantined.statusCode, 404, quarantined.body);
  } finally {
    await world.close();
    await blocked.close();
  }
});

test("concurrent reservations stop at the main, branch, and operator ceilings", async () => {
  const world = await openWorld();
  const racers: pg.Client[] = [];
  try {
    await world.admin.query(`SELECT app.finance_top_up($1::uuid, $2::uuid, 10000::bigint, 'USD', 'race-main')`, [
      makerUser,
      tenant,
    ]);
    await world.admin.query(
      `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
       VALUES ($1, $2, 'USD', 1000000)
       ON CONFLICT (sub_agent_id, currency_code) DO UPDATE SET cap_minor = EXCLUDED.cap_minor`,
      [tenant, branch],
    );
    await world.admin.query(
      `INSERT INTO app.operator_limits (main_agent_id, sub_agent_id, membership_id, currency_code, cap_minor)
       VALUES ($1, $2, $3, 'USD', 1000000)`,
      [tenant, branch, aminaMembership],
    );
    async function draft(id: string, reference: string): Promise<void> {
      await world.admin.query(
        `INSERT INTO app.remittances (
           id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
           source_amount_minor, fee_minor, total_debit_minor, currency_code, status, actor_user_id
         ) VALUES ($1, $2, $3, $4, $5, 7000, 1000, 8000, 'USD', 'DRAFT', $6)`,
        [id, tenant, reference, maria, nora, aminaUser],
      );
    }
    await draft("51111111-1111-4111-8111-111111111401", "RACE-MAIN-A");
    await draft("51111111-1111-4111-8111-111111111402", "RACE-MAIN-B");
    const first = new pg.Client({ connectionString });
    const second = new pg.Client({ connectionString });
    racers.push(first, second);
    await first.connect();
    await second.connect();
    await first.query("SET ROLE app_runtime");
    await second.query("SET ROLE app_runtime");
    const mainRace = await Promise.all([
      reserve(first, aminaUser, "51111111-1111-4111-8111-111111111401", "main-a"),
      reserve(second, aminaUser, "51111111-1111-4111-8111-111111111402", "main-b"),
    ]);
    assert.equal(mainRace.filter((result) => result === "ok").length, 1, mainRace.join(" | "));
    const mainHolds = await world.admin.query<{ count: number; amount: string }>(
      `SELECT count(*)::int AS count, COALESCE(SUM(amount_minor), 0)::text AS amount
       FROM app.funding_holds WHERE main_agent_id = $1 AND status = 'OPEN'`,
      [tenant],
    );
    assert.equal(mainHolds.rows[0]?.count, 1);
    assert.equal(mainHolds.rows[0]?.amount, "8000");

    await world.admin.query(
      `DELETE FROM app.remittance_agent_participations WHERE main_agent_id = $1`,
      [tenant],
    );
    await world.admin.query(`DELETE FROM app.funding_holds WHERE main_agent_id = $1`, [tenant]);
    await world.admin.query(`DELETE FROM app.remittances WHERE main_agent_id = $1`, [tenant]);
    await world.admin.query(`UPDATE app.sub_agent_limits SET cap_minor = 8000 WHERE sub_agent_id = $1`, [branch]);
    await world.admin.query(`SELECT app.finance_top_up($1::uuid, $2::uuid, 100000::bigint, 'USD', 'race-branch')`, [
      makerUser,
      tenant,
    ]);
    await draft("51111111-1111-4111-8111-111111111403", "RACE-BRANCH-A");
    await draft("51111111-1111-4111-8111-111111111404", "RACE-BRANCH-B");
    await world.admin.query(
      `UPDATE app.remittances SET actor_user_id = $2 WHERE id = $1`,
      ["51111111-1111-4111-8111-111111111404", bashirUser],
    );
    const branchRace = await Promise.all([
      reserve(first, aminaUser, "51111111-1111-4111-8111-111111111403", "branch-a"),
      reserve(second, bashirUser, "51111111-1111-4111-8111-111111111404", "branch-b"),
    ]);
    assert.equal(branchRace.filter((result) => result === "ok").length, 1, branchRace.join(" | "));

    await world.admin.query(
      `DELETE FROM app.remittance_agent_participations WHERE main_agent_id = $1`,
      [tenant],
    );
    await world.admin.query(`DELETE FROM app.funding_holds WHERE main_agent_id = $1`, [tenant]);
    await world.admin.query(`DELETE FROM app.remittances WHERE main_agent_id = $1`, [tenant]);
    await world.admin.query(`UPDATE app.sub_agent_limits SET cap_minor = 1000000 WHERE sub_agent_id = $1`, [branch]);
    await world.admin.query(
      `UPDATE app.operator_limits SET cap_minor = 8000 WHERE membership_id = $1`,
      [aminaMembership],
    );
    await draft("51111111-1111-4111-8111-111111111405", "RACE-OP-A");
    await draft("51111111-1111-4111-8111-111111111406", "RACE-OP-B");
    const operatorRace = await Promise.all([
      reserve(first, aminaUser, "51111111-1111-4111-8111-111111111405", "op-a"),
      reserve(second, aminaUser, "51111111-1111-4111-8111-111111111406", "op-b"),
    ]);
    assert.equal(operatorRace.filter((result) => result === "ok").length, 1, operatorRace.join(" | "));
    const operatorHolds = await world.admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app.funding_holds WHERE membership_id = $1 AND status = 'OPEN'`,
      [aminaMembership],
    );
    assert.equal(operatorHolds.rows[0]?.count, 1);
  } finally {
    await Promise.all(racers.map((client) => client.end().catch(() => undefined)));
    await world.close();
  }
});

test("duplicate payout commands and a timeout followed by success capture once", async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString, { restrictToRuntimeRole: true });
  const shared = {
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    customers: database.customers,
    finance: database.finance,
    transfers: database.transfers,
    callbackSecret,
    fakeVerifierEnabled: true,
  };
  const accepted = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("accepted") });
  const unknown = buildApp({ ...shared, payoutProvider: createScriptedPayoutProvider("unknown") });
  try {
    await seedSecurityWorld(admin);
    const amina = await sign(aminaAuth);
    const maker = await sign(makerAuth);
    await accepted.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "payout-top-up" },
      payload: { amountMinor: 500000, currencyCode: "USD" },
    });
    const session = await accepted.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(amina),
      payload: { purpose: "SEND", e164: "+15551230012", givenName: "Maria", familyName: "Santos" },
    });
    await accepted.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
      headers: auth(amina),
      payload: { decision: "reuse", customerReference: "CUS-MARIA" },
    });
    async function ready(amount: number, key: string): Promise<{ id: string; idempotencyKey: string }> {
      const draft = await accepted.inject({
        method: "POST",
        url: "/transfers",
        headers: { ...auth(amina), "idempotency-key": `${key}-draft` },
        payload: { senderCustomerId: maria, receiverCustomerId: nora, sourceAmountMinor: amount, feeMinor: 0 },
      });
      const id = (draft.json() as { id: string }).id;
      await admin.query(
        `UPDATE app.remittances
         SET purpose_code = 'FAMILY_SUPPORT', purpose_label = 'Family support'
         WHERE id = $1`,
        [id],
      );
      await accepted.inject({ method: "POST", url: `/transfers/${id}/review`, headers: auth(amina) });
      await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/commit`,
        headers: { ...auth(amina), "idempotency-key": `${key}-commit` },
      });
      const submitted = await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/submission`,
        headers: { ...auth(amina), "idempotency-key": `${key}-submit` },
      });
      assert.equal(submitted.statusCode, 200, submitted.body);
      const again = await accepted.inject({
        method: "POST",
        url: `/transfers/${id}/submission`,
        headers: { ...auth(amina), "idempotency-key": `${key}-submit` },
      });
      assert.equal(again.statusCode, 200, again.body);
      assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.outbox_events WHERE remittance_id = $1`, [id]), 1);
      return { id, idempotencyKey: (submitted.json() as { idempotencyKey: string }).idempotencyKey };
    }
    const first = await ready(4000, "dup");
    const claimed = await accepted.inject({ method: "POST", url: `/transfers/${first.id}/dispatch`, headers: auth(amina) });
    assert.equal(claimed.statusCode, 200, claimed.body);
    const secondClaim = await accepted.inject({ method: "POST", url: `/transfers/${first.id}/dispatch`, headers: auth(amina) });
    assert.equal((secondClaim.json() as { claimed: boolean }).claimed, false);
    const fields = { amountMinor: 4000, eventId: "evt-security-dup", idempotencyKey: first.idempotencyKey, outcome: "succeeded" };
    const callback = await accepted.inject({
      method: "POST",
      url: "/provider-callbacks/fake-payout",
      headers: { "x-provider-signature": signCallback(callbackSecret, fields) },
      payload: fields,
    });
    assert.equal(callback.statusCode, 200, callback.body);
    const duplicate = await accepted.inject({
      method: "POST",
      url: "/provider-callbacks/fake-payout",
      headers: { "x-provider-signature": signCallback(callbackSecret, fields) },
      payload: fields,
    });
    assert.equal(duplicate.statusCode, 200, duplicate.body);
    assert.equal(
      await count(admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE remittance_id = $1 AND kind <> 'REVERSAL'`, [first.id]),
      1,
    );
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.provider_events WHERE provider_event_id = 'evt-security-dup'`), 1);

    const delayed = await ready(7000, "unknown");
    const unknownDispatch = await unknown.inject({
      method: "POST",
      url: `/transfers/${delayed.id}/dispatch`,
      headers: auth(amina),
    });
    assert.equal(unknownDispatch.statusCode, 200, unknownDispatch.body);
    const held = await admin.query<{ status: string; resolution: string }>(
      `SELECT h.status, r.provider_resolution AS resolution
       FROM app.funding_holds h JOIN app.remittances r ON r.id = h.remittance_id
       WHERE r.id = $1`,
      [delayed.id],
    );
    assert.equal(held.rows[0]?.status, "OPEN");
    assert.equal(held.rows[0]?.resolution, "UNKNOWN");
    const later = { amountMinor: 7000, eventId: "evt-security-later", idempotencyKey: delayed.idempotencyKey, outcome: "succeeded" };
    const success = await unknown.inject({
      method: "POST",
      url: "/provider-callbacks/fake-payout",
      headers: { "x-provider-signature": signCallback(callbackSecret, later) },
      payload: later,
    });
    assert.equal(success.statusCode, 200, success.body);
    assert.equal(
      await count(admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE remittance_id = $1 AND kind <> 'REVERSAL'`, [delayed.id]),
      1,
    );
    const bad = { ...later, eventId: "evt-security-bad", amountMinor: 1 };
    const journals = await count(admin, `SELECT count(*)::int AS count FROM app.journal_entries`);
    const invalid = await unknown.inject({
      method: "POST",
      url: "/provider-callbacks/fake-payout",
      headers: { "x-provider-signature": signCallback(callbackSecret, bad) },
      payload: bad,
    });
    assert.equal((invalid.json() as { applied: boolean }).applied, false);
    assert.equal(await count(admin, `SELECT count(*)::int AS count FROM app.journal_entries`), journals);
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await accepted.close();
    await unknown.close();
    await database.disconnect();
    await admin.end();
  }
});

test("a disabled membership cannot act, and the proposer can approve an adjustment", async () => {
  const world = await openWorld();
  try {
    const disabled = await sign(disabledAuth);
    const maker = await sign(makerAuth);
    const amina = await sign(aminaAuth);
    const denied = await world.app.inject({ method: "GET", url: `/customers/${maria}`, headers: auth(disabled) });
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE membership_id = $1`, [disabledMembership]),
      0,
    );
    await world.admin.query(`UPDATE app.memberships SET deactivated_at = clock_timestamp() WHERE id = $1`, [aminaMembership]);
    const deactivated = await world.app.inject({ method: "GET", url: `/customers/${maria}`, headers: auth(amina) });
    assert.equal(deactivated.statusCode, 403, deactivated.body);

    const proposed = await world.app.inject({
      method: "POST",
      url: "/adjustments",
      headers: { ...auth(maker), "idempotency-key": "security-adjust" },
      payload: { mainAgentId: tenant, kind: "PREPAID_TOPUP", amountMinor: 2500, currencyCode: "USD" },
    });
    assert.equal(proposed.statusCode, 200, proposed.body);
    const posted = proposed.json() as { id: string; status: string; decidedBy: string };
    assert.equal(posted.status, "POSTED");
    assert.equal(posted.decidedBy, makerUser);
    const journals = await count(world.admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`);
    const self = await world.app.inject({
      method: "POST",
      url: `/adjustments/${posted.id}/approval`,
      headers: auth(maker),
    });
    assert.equal(self.statusCode, 200, self.body);
    assert.equal((self.json() as { decidedBy: string }).decidedBy, makerUser);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`),
      journals,
    );
    const replay = await world.app.inject({
      method: "POST",
      url: `/adjustments/${posted.id}/approval`,
      headers: auth(maker),
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`),
      journals,
    );
  } finally {
    await world.close();
  }
});

test("a platform finance user records a prepaid top-up and it posts", async () => {
  const world = await openWorld();
  try {
    const maker = await sign(makerAuth);
    const direct = await world.app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "direct-top-up" },
      payload: { amountMinor: 100, currencyCode: "USD" },
    });
    assert.equal(direct.statusCode, 200, direct.body);
    assert.equal(
      await count(world.admin, `SELECT count(*)::int AS count FROM app.journal_entries WHERE kind = 'PREPAID_TOPUP'`),
      1,
    );
  } finally {
    await world.close();
  }
});

test("private customer responses send Cache-Control no-store", async () => {
  const world = await openWorld();
  try {
    const amina = await sign(aminaAuth);
    const maker = await sign(makerAuth);
    await world.app.inject({
      method: "POST",
      url: `/main-agents/${tenant}/top-ups`,
      headers: { ...auth(maker), "idempotency-key": "cache-top-up" },
      payload: { amountMinor: 50000, currencyCode: "USD" },
    });
    const session = await world.app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(amina),
      payload: { purpose: "SEND", e164: "+15551230013", givenName: "Maria", familyName: "Santos" },
    });
    await world.app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${(session.json() as { id: string }).id}/fake-decision`,
      headers: auth(amina),
      payload: { decision: "reuse", customerReference: "CUS-MARIA" },
    });
    const draft = await world.app.inject({
      method: "POST",
      url: "/transfers",
      headers: { ...auth(amina), "idempotency-key": "cache-draft" },
      payload: { senderCustomerId: maria, receiverCustomerId: nora, sourceAmountMinor: 1500, feeMinor: 0 },
    });
    const id = (draft.json() as { id: string }).id;
    await world.app.inject({ method: "POST", url: `/transfers/${id}/review`, headers: auth(amina) });
    await world.app.inject({
      method: "POST",
      url: `/transfers/${id}/commit`,
      headers: { ...auth(amina), "idempotency-key": "cache-commit" },
    });
    const history = await world.app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(amina),
    });
    assert.equal(history.statusCode, 200, history.body);
    assert.equal(history.headers["cache-control"], "no-store");
    const receipt = await world.app.inject({
      method: "GET",
      url: `/transfers/${id}`,
      headers: auth(amina),
    });
    assert.equal(receipt.headers["cache-control"], "no-store");
  } finally {
    await world.close();
  }
});

async function reserve(client: pg.Client, actor: string, remittanceId: string, key: string): Promise<string> {
  try {
    await client.query("BEGIN");
    await client.query(`SELECT app.finance_reserve($1::uuid, $2::uuid, $3::text)`, [actor, remittanceId, key]);
    await client.query("COMMIT");
    return "ok";
  } catch (error) {
    await client.query("ROLLBACK");
    return error instanceof Error ? error.message : "fail";
  }
}

