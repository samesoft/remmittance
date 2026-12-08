import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "customer-integration-secret";

const tenant = "f4111111-1111-4111-8111-111111111111";
const branch = "f4111111-1111-4111-8111-111111111201";
const aminaUser = "f4111111-1111-4111-8111-111111111011";
const aminaAuth = "f4111111-1111-4111-8111-111111111012";
const aminaMembership = "f4111111-1111-4111-8111-111111111013";
const bashirUser = "f4111111-1111-4111-8111-111111111021";
const bashirAuth = "f4111111-1111-4111-8111-111111111022";
const bashirMembership = "f4111111-1111-4111-8111-111111111023";
const danaUser = "f4111111-1111-4111-8111-111111111031";
const danaAuth = "f4111111-1111-4111-8111-111111111032";
const danaMembership = "f4111111-1111-4111-8111-111111111033";
const maria = "f4111111-1111-4111-8111-111111111501";
const nora = "f4111111-1111-4111-8111-111111111502";
const sam = "f4111111-1111-4111-8111-111111111503";
const kim = "f4111111-1111-4111-8111-111111111504";
const remit100 = "f4111111-1111-4111-8111-111111111901";
const remit250 = "f4111111-1111-4111-8111-111111111902";
const remitSplit = "f4111111-1111-4111-8111-111111111903";
const mariaPhone = "+15551230001";

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("operator customer history stays personal", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const app = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    customers: database.customers,
    fakeVerifierEnabled: true,
  });
  const blocked = buildApp({
    checkDatabase: () => database.check(),
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
    }),
    customers: database.customers,
    fakeVerifierEnabled: false,
  });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'harbor-customers', 'Harbor')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'market', 'Market')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Amina'), ($3, $4, 'Bashir'), ($5, $6, 'Dana')`,
      [aminaUser, aminaAuth, bashirUser, bashirAuth, danaUser, danaAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $4, $5, $6, 'OPERATOR'),
         ($2, $4, $5, $7, 'OPERATOR'),
         ($3, $4, $5, $8, 'OPERATOR')`,
      [aminaMembership, bashirMembership, danaMembership, tenant, branch, aminaUser, bashirUser, danaUser],
    );
    await admin.query(
      `INSERT INTO app.customers
         (id, main_agent_id, customer_reference, given_name, family_name)
       VALUES
         ($1, $5, 'MSL-MARIA', 'Maria', 'Santos'),
         ($2, $5, 'NRA-NORA', 'Nora', 'Diaz'),
         ($3, $5, 'SAM-1', 'Sam', 'Okoye'),
         ($4, $5, 'KIM-1', 'Kim', 'Okoye')`,
      [maria, nora, sam, kim, tenant],
    );
    await admin.query(
      `INSERT INTO app.customer_mobile_assignments
         (id, main_agent_id, customer_id, e164, assigned_at, is_active_contact, actor_user_id)
       VALUES ('f4111111-1111-4111-8111-111111111701', $1, $2, $3, timestamptz '2026-01-01', true, $4)`,
      [tenant, maria, mariaPhone, aminaUser],
    );
    await admin.query(
      `INSERT INTO app.customer_documents (
         id, main_agent_id, customer_id, document_type, issuing_country, expiry_date, object_key,
         file_name, content_type, byte_size, scan_status, review_status, actor_user_id
       ) VALUES (
         'f4111111-1111-4111-8111-111111111801', $1, $2, 'PASSPORT', 'US', DATE '2030-12-31', 'f4111111111141118111111111111801',
         'passport.pdf', 'application/pdf', 1200, 'PENDING', 'UNREVIEWED', $3
       )`,
      [tenant, maria, aminaUser],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status
       ) VALUES
         ($1, $4, 'MARIA-100', $5, $6, 10000, 0, 10000, 'USD', 'PAID'),
         ($2, $4, 'MARIA-250', $5, $6, 25000, 0, 25000, 'USD', 'PAID'),
         ($3, $4, 'SPLIT-400', $7, $8, 4000, 0, 4000, 'USD', 'PAID')`,
      [remit100, remit250, remitSplit, tenant, maria, nora, sam, kim],
    );
    await admin.query(
      `INSERT INTO app.remittance_agent_participations
         (id, main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
       VALUES
         ('f4111111-1111-4111-8111-111111111a01', $1, $2, $3, $4, 'SEND', now()),
         ('f4111111-1111-4111-8111-111111111a02', $1, $5, $6, $4, 'SEND', now()),
         ('f4111111-1111-4111-8111-111111111a03', $1, $7, $3, $4, 'SEND', now()),
         ('f4111111-1111-4111-8111-111111111a04', $1, $7, $6, $4, 'PAYOUT', now())`,
      [tenant, remit100, aminaMembership, branch, remit250, bashirMembership, remitSplit],
    );

    const amina = await sign(aminaAuth);
    const bashir = await sign(bashirAuth);
    const dana = await sign(danaAuth);
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    const aminaHistory = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(amina),
    });
    assert.equal(aminaHistory.statusCode, 200);
    const aminaBody = aminaHistory.json() as {
      count: number;
      totalSourceAmountMinor: number;
      transfers: Array<{ transferReference: string }>;
    };
    assert.equal(aminaBody.count, 1);
    assert.equal(aminaBody.totalSourceAmountMinor, 10000);
    assert.equal(aminaBody.transfers.length, 1);
    assert.equal(aminaBody.transfers[0]?.transferReference, "MARIA-100");
    assert.equal(aminaHistory.body.includes("MARIA-250"), false);
    assert.equal(aminaHistory.body.includes("Bashir"), false);
    assert.equal(aminaHistory.body.includes("Amina"), false);

    const bashirHistory = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(bashir),
    });
    assert.equal(bashirHistory.statusCode, 200);
    const bashirBody = bashirHistory.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(bashirBody.count, 1);
    assert.equal(bashirBody.totalSourceAmountMinor, 25000);
    assert.equal(bashirHistory.body.includes("MARIA-100"), false);

    const hiddenReference = await app.inject({
      method: "GET",
      url: "/served-customers?customerReference=MSL-MARIA",
      headers: auth(dana),
    });
    assert.equal(hiddenReference.statusCode, 404);
    assert.equal(hiddenReference.body.includes("Maria"), false);
    assert.equal(hiddenReference.body.includes("Santos"), false);

    const hiddenReceipt = await app.inject({
      method: "GET",
      url: `/transfers/${remit250}`,
      headers: auth(amina),
    });
    assert.equal(hiddenReceipt.statusCode, 404);
    const hiddenOnPage = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers/${remit250}`,
      headers: auth(amina),
    });
    assert.equal(hiddenOnPage.statusCode, 404);

    const hiddenSearch = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers?q=MARIA-250`,
      headers: auth(amina),
    });
    assert.equal(hiddenSearch.statusCode, 200);
    const hiddenSearchBody = hiddenSearch.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(hiddenSearchBody.count, 0);
    assert.equal(hiddenSearchBody.totalSourceAmountMinor, 0);

    const exported = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers?format=csv`,
      headers: auth(amina),
    });
    assert.equal(exported.statusCode, 200);
    assert.equal(exported.body.includes("MARIA-100"), true);
    assert.equal(exported.body.includes("MARIA-250"), false);
    assert.equal(exported.body.includes("Bashir"), false);

    const paged = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers?limit=1`,
      headers: auth(amina),
    });
    const pagedBody = paged.json() as { count: number; totalSourceAmountMinor: number; transfers: unknown[] };
    assert.equal(pagedBody.count, 1);
    assert.equal(pagedBody.totalSourceAmountMinor, 10000);
    assert.equal(pagedBody.transfers.length, 1);

    const samForAmina = await app.inject({
      method: "GET",
      url: `/customers/${sam}/transfers`,
      headers: auth(amina),
    });
    assert.equal(samForAmina.statusCode, 200);
    assert.equal(samForAmina.body.includes("SPLIT-400"), true);
    assert.equal(samForAmina.body.includes("Bashir"), false);
    const samForBashir = await app.inject({
      method: "GET",
      url: `/customers/${sam}/transfers`,
      headers: auth(bashir),
    });
    assert.equal(samForBashir.statusCode, 404);
    const kimForBashir = await app.inject({
      method: "GET",
      url: `/customers/${kim}/transfers`,
      headers: auth(bashir),
    });
    assert.equal(kimForBashir.statusCode, 200);
    assert.equal(kimForBashir.body.includes("SPLIT-400"), true);
    assert.equal(kimForBashir.body.includes("Amina"), false);
    const kimForAmina = await app.inject({
      method: "GET",
      url: `/customers/${kim}/transfers`,
      headers: auth(amina),
    });
    assert.equal(kimForAmina.statusCode, 404);

    const splitReceipt = await app.inject({
      method: "GET",
      url: `/transfers/${remitSplit}`,
      headers: auth(amina),
    });
    assert.equal(splitReceipt.statusCode, 200);
    assert.equal(splitReceipt.body.includes("Bashir"), false);
    const splitForDana = await app.inject({
      method: "GET",
      url: `/transfers/${remitSplit}`,
      headers: auth(dana),
    });
    assert.equal(splitForDana.statusCode, 404);

    const claim = await app.inject({
      method: "POST",
      url: "/remittance-agent-participations",
      headers: auth(amina),
      payload: { remittanceId: remit250, membershipId: aminaMembership, side: "SEND" },
    });
    assert.equal(claim.statusCode, 404);
    const participationCount = await admin.query(
      `SELECT count(*)::int AS count FROM app.remittance_agent_participations WHERE remittance_id = $1`,
      [remit250],
    );
    assert.equal(participationCount.rows[0]?.count, 1);

    const phoneDraft = await app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(dana),
      payload: {
        purpose: "SEND",
        e164: mariaPhone,
        givenName: "Maria",
        familyName: "Santos",
      },
    });
    assert.equal(phoneDraft.statusCode, 201);
    const phoneDraftBody = phoneDraft.json() as { id: string };
    assert.equal(phoneDraft.body.includes(maria), false);
    const draftRow = await admin.query(
      `SELECT customer_id FROM app.customer_verification_sessions WHERE id = $1`,
      [phoneDraftBody.id],
    );
    assert.equal(draftRow.rows[0]?.customer_id, null);
    const profileBeforeApproval = await app.inject({
      method: "GET",
      url: `/customers/${maria}`,
      headers: auth(dana),
    });
    assert.equal(profileBeforeApproval.statusCode, 404);

    const abandoned = await app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${phoneDraftBody.id}/abandon`,
      headers: auth(dana),
    });
    assert.equal(abandoned.statusCode, 200);
    const abandonedDecision = await app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${phoneDraftBody.id}/fake-decision`,
      headers: auth(dana),
      payload: { decision: "reuse", customerReference: "MSL-MARIA" },
    });
    assert.equal(abandonedDecision.statusCode, 409);
    const stillNoProfile = await app.inject({
      method: "GET",
      url: `/customers/${maria}`,
      headers: auth(dana),
    });
    assert.equal(stillNoProfile.statusCode, 404);

    const duplicate = await app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(dana),
      payload: { purpose: "SEND", e164: "+15551230009", givenName: "Maria", familyName: "Santos" },
    });
    const duplicateId = (duplicate.json() as { id: string }).id;
    const duplicateDecision = await app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${duplicateId}/fake-decision`,
      headers: auth(dana),
      payload: { decision: "create" },
    });
    assert.equal(duplicateDecision.statusCode, 200);
    const duplicateCustomer = (duplicateDecision.json() as { customerId: string }).customerId;
    assert.notEqual(duplicateCustomer, maria);
    const nameCount = await admin.query(
      `SELECT count(*)::int AS count FROM app.customers
       WHERE main_agent_id = $1 AND given_name = 'Maria' AND family_name = 'Santos'`,
      [tenant],
    );
    assert.equal(nameCount.rows[0]?.count, 2);

    const danielSession = await app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(dana),
      payload: { purpose: "SEND", e164: "+15551230008", givenName: "Daniel", familyName: "Pell" },
    });
    const danielSessionId = (danielSession.json() as { id: string }).id;
    const danielDecision = await app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${danielSessionId}/fake-decision`,
      headers: auth(dana),
      payload: { decision: "create" },
    });
    assert.equal(danielDecision.statusCode, 200);
    const daniel = (danielDecision.json() as { customerId: string }).customerId;

    const freshBlocked = await blocked.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(dana),
      payload: { purpose: "PAYOUT", e164: "+15551230007", givenName: "Una", familyName: "Voss" },
    });
    const freshBlockedId = (freshBlocked.json() as { id: string }).id;
    const refused = await blocked.inject({
      method: "POST",
      url: `/customer-verification-sessions/${freshBlockedId}/fake-decision`,
      headers: auth(dana),
      payload: { decision: "create" },
    });
    assert.equal(refused.statusCode, 403);
    const una = await admin.query(
      `SELECT count(*)::int AS count FROM app.customers WHERE given_name = 'Una'`,
    );
    assert.equal(una.rows[0]?.count, 0);

    const reassigned = await app.inject({
      method: "POST",
      url: `/customers/${daniel}/mobile-numbers/reassign`,
      headers: auth(dana),
      payload: { e164: mariaPhone, asActive: true },
    });
    assert.equal(reassigned.statusCode, 200);
    assert.equal(reassigned.body.includes(maria), false);

    const added = await app.inject({
      method: "POST",
      url: `/customers/${daniel}/mobile-numbers`,
      headers: auth(dana),
      payload: { e164: "+15551230002", asActive: false },
    });
    assert.equal(added.statusCode, 200);
    const secondId = (added.json() as { assignmentId: string }).assignmentId;
    const switched = await app.inject({
      method: "POST",
      url: `/customers/${daniel}/mobile-numbers/${secondId}/active`,
      headers: auth(dana),
      payload: {},
    });
    assert.equal(switched.statusCode, 200);
    const verified = await app.inject({
      method: "POST",
      url: `/customers/${daniel}/mobile-numbers/${secondId}/verification`,
      headers: auth(dana),
      payload: {},
    });
    assert.equal(verified.statusCode, 200);

    const owners = await admin.query(
      `SELECT customer_id, ended_at IS NULL AS current, is_active_contact, verified_at IS NOT NULL AS verified
       FROM app.customer_mobile_assignments
       WHERE e164 IN ($1, '+15551230002')
       ORDER BY e164, assigned_at`,
      [mariaPhone],
    );
    const mariaStillOwns = owners.rows.some(
      (row) => row.customer_id === maria && row.current === true,
    );
    assert.equal(mariaStillOwns, false);
    const mariaHistory = owners.rows.some((row) => row.customer_id === maria && row.current === false);
    assert.equal(mariaHistory, true);
    const danielActive = owners.rows.find(
      (row) => row.customer_id === daniel && row.current === true && row.is_active_contact === true,
    );
    assert.equal(danielActive?.verified, true);

    const mariaTransfers = await admin.query(
      `SELECT count(*)::int AS count FROM app.remittances WHERE sender_customer_id = $1`,
      [maria],
    );
    assert.equal(mariaTransfers.rows[0]?.count, 2);
    const danielTransfers = await admin.query(
      `SELECT count(*)::int AS count FROM app.remittances
       WHERE sender_customer_id = $1 OR receiver_customer_id = $1`,
      [daniel],
    );
    assert.equal(danielTransfers.rows[0]?.count, 0);
    const mariaDocument = await admin.query(
      `SELECT customer_id FROM app.customer_documents WHERE object_key = 'f4111111111141118111111111111801'`,
    );
    assert.equal(mariaDocument.rows[0]?.customer_id, maria);
    const danielDocuments = await admin.query(
      `SELECT count(*)::int AS count FROM app.customer_documents WHERE customer_id = $1`,
      [daniel],
    );
    assert.equal(danielDocuments.rows[0]?.count, 0);

    const danaSeesMaria = await app.inject({
      method: "GET",
      url: `/customers/${maria}`,
      headers: auth(dana),
    });
    assert.equal(danaSeesMaria.statusCode, 404);
    const danaHistory = await app.inject({
      method: "GET",
      url: `/customers/${daniel}/transfers`,
      headers: auth(dana),
    });
    assert.equal(danaHistory.statusCode, 200);
    const danaHistoryBody = danaHistory.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(danaHistoryBody.count, 0);
    assert.equal(danaHistoryBody.totalSourceAmountMinor, 0);
    assert.equal(danaHistory.body.includes("MARIA-100"), false);
    assert.equal(danaHistory.body.includes("MARIA-250"), false);

    const aminaAfterMove = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(amina),
    });
    const aminaAfterBody = aminaAfterMove.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(aminaAfterBody.count, 1);
    assert.equal(aminaAfterBody.totalSourceAmountMinor, 10000);

    const reuseSession = await app.inject({
      method: "POST",
      url: "/customer-verification-sessions",
      headers: auth(dana),
      payload: { purpose: "PAYOUT", e164: "+15551230006", givenName: "Maria", familyName: "Santos" },
    });
    const reuseSessionId = (reuseSession.json() as { id: string }).id;
    const reuse = await app.inject({
      method: "POST",
      url: `/customer-verification-sessions/${reuseSessionId}/fake-decision`,
      headers: auth(dana),
      payload: { decision: "reuse", customerReference: "MSL-MARIA" },
    });
    assert.equal(reuse.statusCode, 200);
    assert.equal((reuse.json() as { customerId: string }).customerId, maria);
    const reusedHistory = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers`,
      headers: auth(dana),
    });
    const reusedBody = reusedHistory.json() as { count: number; totalSourceAmountMinor: number };
    assert.equal(reusedHistory.statusCode, 200);
    assert.equal(reusedBody.count, 0);
    assert.equal(reusedBody.totalSourceAmountMinor, 0);
    assert.equal(reusedHistory.body.includes("MARIA-100"), false);

    await admin.query(
      `INSERT INTO app.customers
         (id, main_agent_id, customer_reference, given_name, family_name, residence_country)
       VALUES
         ('f4111111-1111-4111-8111-111111111505', $1, 'YUS-AMINA', 'Amina', 'Yusuf', 'KE'),
         ('f4111111-1111-4111-8111-111111111506', $1, 'DRF-SECRET', 'Secret', 'Draft', 'KE')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.customer_mobile_assignments
         (id, main_agent_id, customer_id, e164, assigned_at, is_active_contact, actor_user_id)
       VALUES
         ('f4111111-1111-4111-8111-111111111702', $1, 'f4111111-1111-4111-8111-111111111505', '+254700009082', timestamptz '2026-02-01', true, $2)`,
      [tenant, aminaUser],
    );
    await admin.query(
      `INSERT INTO app.remittances (
         id, main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
         source_amount_minor, fee_minor, total_debit_minor, currency_code, status
       ) VALUES
         ('f4111111-1111-4111-8111-111111111904', $1, 'AMINA-ONLY', $2, 'f4111111-1111-4111-8111-111111111505', 8100, 0, 8100, 'USD', 'PAID'),
         ('f4111111-1111-4111-8111-111111111905', $1, 'DRAFT-SECRET', $2, 'f4111111-1111-4111-8111-111111111506', 1200, 0, 1200, 'USD', 'DRAFT')`,
      [tenant, maria],
    );
    await admin.query(
      `INSERT INTO app.remittance_agent_participations
         (id, main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at)
       VALUES
         ('f4111111-1111-4111-8111-111111111a05', $1, 'f4111111-1111-4111-8111-111111111904', $2, $3, 'SEND', now())`,
      [tenant, aminaMembership, branch],
    );

    const aminaReceivers = await app.inject({
      method: "GET",
      url: `/served-customers/${maria}/receivers?limit=1`,
      headers: auth(amina),
    });
    assert.equal(aminaReceivers.statusCode, 200);
    const aminaReceiverPage = aminaReceivers.json() as {
      items: Array<{ givenName: string; familyName: string; residenceCountry: string | null }>;
      nextCursor: string | null;
    };
    assert.equal(aminaReceiverPage.items.length, 1);
    assert.equal(aminaReceivers.body.includes("8100"), false);
    assert.equal(aminaReceivers.body.includes("Secret"), false);
    assert.ok(aminaReceiverPage.nextCursor);
    const aminaNext = await app.inject({
      method: "GET",
      url: `/served-customers/${maria}/receivers?limit=1&cursor=${encodeURIComponent(aminaReceiverPage.nextCursor ?? "")}`,
      headers: auth(amina),
    });
    assert.equal(aminaNext.statusCode, 200);
    const aminaNames = `${aminaReceivers.body} ${aminaNext.body}`;
    assert.equal(aminaNames.includes("Yusuf"), true);
    assert.equal(aminaNames.includes("Nora"), true);
    assert.equal(aminaNext.body.includes("Secret"), false);

    const bashirReceivers = await app.inject({
      method: "GET",
      url: `/served-customers/${maria}/receivers`,
      headers: auth(bashir),
    });
    assert.equal(bashirReceivers.statusCode, 200);
    const bashirReceiverPage = bashirReceivers.json() as { items: Array<{ familyName: string }> };
    assert.deepEqual(
      bashirReceiverPage.items.map((item) => item.familyName),
      ["Diaz"],
    );
    assert.equal(bashirReceivers.body.includes("Yusuf"), false);
    assert.equal(bashirReceivers.body.includes("Secret"), false);
    assert.equal(bashirReceivers.body.includes("8100"), false);

    const searched = await app.inject({
      method: "GET",
      url: `/served-customers/${maria}/receivers?q=Yusuf`,
      headers: auth(bashir),
    });
    assert.equal(searched.statusCode, 200);
    assert.equal((searched.json() as { items: unknown[] }).items.length, 0);

    const aminaReference = await app.inject({
      method: "GET",
      url: "/served-customers?customerReference=MSL-MARIA",
      headers: auth(amina),
    });
    assert.equal(aminaReference.statusCode, 200);
    assert.equal((aminaReference.json() as { customer: { customerId: string } }).customer.customerId, maria);

    const impersonated = await app.inject({
      method: "GET",
      url: `/customers/${maria}/transfers?operatorId=${bashirUser}`,
      headers: auth(amina),
    });
    assert.equal(impersonated.statusCode, 403);
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await blocked.close();
    await app.close();
    await database.disconnect();
    await admin.end();
  }
});
