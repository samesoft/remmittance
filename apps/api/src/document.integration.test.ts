import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createDatabase } from "@remit/db";
import { SignJWT } from "jose";
import pg from "pg";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";
import { createFixedScanner, createUnavailableScanner } from "./scanner";
import { createPrivateMemoryStorage, finalBucket, quarantineBucket } from "./storage";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const skip = connectionString ? false : "SCHEMA_TEST_DATABASE_URL is not set";
const secret = "document-integration-secret";

const tenant = "a6111111-1111-4111-8111-111111111111";
const branch = "a6111111-1111-4111-8111-111111111201";
const operatorUser = "a6111111-1111-4111-8111-111111111011";
const operatorAuth = "a6111111-1111-4111-8111-111111111012";
const operatorMembership = "a6111111-1111-4111-8111-111111111013";
const reviewerUser = "a6111111-1111-4111-8111-111111111021";
const reviewerAuth = "a6111111-1111-4111-8111-111111111022";
const reviewerMembership = "a6111111-1111-4111-8111-111111111023";
const otherTenant = "a6222222-2222-4222-8222-222222222222";
const otherBranch = "a6222222-2222-4222-8222-222222222201";
const otherUser = "a6222222-2222-4222-8222-222222222011";
const otherAuth = "a6222222-2222-4222-8222-222222222012";
const otherMembership = "a6222222-2222-4222-8222-222222222013";
const customer = "a6111111-1111-4111-8111-111111111501";
const documentNumber = "AB12CD5678";
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

test("customer files stay private until a clean reviewed read", { skip }, async () => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const database = createDatabase(connectionString ?? "", { restrictToRuntimeRole: true });
  const storage = createPrivateMemoryStorage();
  const authenticate = createRequestAuthenticator({
    secret,
    loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
  });
  const shared = {
    checkDatabase: () => database.check(),
    authenticate,
    customers: database.customers,
    documents: database.documents,
    storage,
  };
  const cleanApp = buildApp({ ...shared, scanner: createFixedScanner("clean") });
  const rejectedApp = buildApp({ ...shared, scanner: createFixedScanner("rejected") });
  const unavailableApp = buildApp({ ...shared, scanner: createUnavailableScanner() });

  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES
         ($1, 'harbor-docs', 'Harbor'),
         ($2, 'other-docs', 'Other')`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
         ($1, $2, 'market', 'Market'),
         ($3, $4, 'other', 'Other')`,
      [branch, tenant, otherBranch, otherTenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Mina'), ($3, $4, 'Rae'), ($5, $6, 'Omar')`,
      [operatorUser, operatorAuth, reviewerUser, reviewerAuth, otherUser, otherAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $4, $5, $6, 'OPERATOR'),
         ($2, $4, $5, $7, 'DOCUMENT_REVIEWER'),
         ($3, $8, $9, $10, 'DOCUMENT_REVIEWER')`,
      [
        operatorMembership,
        reviewerMembership,
        otherMembership,
        tenant,
        branch,
        operatorUser,
        reviewerUser,
        otherTenant,
        otherBranch,
        otherUser,
      ],
    );
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name)
       VALUES ($1, $2, 'MINA-1', 'Mina', 'Cole')`,
      [customer, tenant],
    );
    await admin.query(
      `INSERT INTO app.customer_verification_sessions (
         id, main_agent_id, sub_agent_id, membership_id, purpose, status,
         e164, given_name, family_name, customer_id, verifier, approved_at
       ) VALUES (
         'a6111111-1111-4111-8111-111111111601', $1, $2, $3, 'SEND', 'APPROVED',
         '+15551230001', 'Mina', 'Cole', $4, 'FAKE', now()
       )`,
      [tenant, branch, operatorMembership, customer],
    );

    const operator = await sign(operatorAuth);
    const reviewer = await sign(reviewerAuth);
    const outsider = await sign(otherAuth);
    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    async function openUpload(
      app: typeof cleanApp,
      body: Record<string, unknown>,
      previousId?: string,
    ) {
      return app.inject({
        method: "POST",
        url: previousId
          ? `/customers/${customer}/documents/${previousId}/replacement`
          : `/customers/${customer}/documents`,
        headers: { ...auth(operator), "content-type": "application/json" },
        payload: body,
      });
    }

    async function sendBytes(app: typeof cleanApp, token: string, bytes: Buffer, contentType: string) {
      return app.inject({
        method: "PUT",
        url: "/document-uploads",
        headers: {
          ...auth(operator),
          "content-type": contentType,
          "upload-token": token,
        },
        payload: bytes,
      });
    }

    const opened = await openUpload(cleanApp, {
      documentType: "PASSPORT",
      issuingCountry: "US",
      expiryDate: "2030-12-31",
      fileName: "passport.png",
      contentType: "image/png",
      byteSize: png.length,
      documentNumber,
    });
    assert.equal(opened.statusCode, 200);
    const grant = opened.json() as { documentId: string; uploadToken: string; expiresAt: string };
    assert.equal(typeof grant.uploadToken, "string");
    assert.equal(opened.body.includes(documentNumber), false);
    assert.equal(opened.body.includes("objectKey"), false);
    const stored = await admin.query<{ object_key: string }>(
      "SELECT object_key FROM app.customer_documents WHERE id = $1",
      [grant.documentId],
    );
    const objectKey = stored.rows[0]?.object_key ?? "";
    assert.match(objectKey, /^[a-f0-9]{32}$/);
    assert.equal(opened.body.includes(objectKey), false);

    const uploaded = await sendBytes(cleanApp, grant.uploadToken, png, "image/png");
    assert.equal(uploaded.statusCode, 200);
    assert.equal((uploaded.json() as { scanStatus: string }).scanStatus, "CLEAN");
    assert.equal(uploaded.body.includes(objectKey), false);
    assert.equal(uploaded.body.includes(documentNumber), false);

    const metadata = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents`,
      headers: auth(operator),
    });
    assert.equal(metadata.statusCode, 200);
    const listed = metadata.json() as Array<Record<string, unknown>>;
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.maskedNumber, `····${documentNumber.slice(-4)}`);
    assert.equal("contentType" in (listed[0] ?? {}), false);
    assert.equal("objectKey" in (listed[0] ?? {}), false);
    assert.equal(metadata.body.includes(documentNumber), false);
    assert.equal(metadata.body.includes(objectKey), false);

    const operatorFile = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${grant.documentId}/file?objectKey=${objectKey}`,
      headers: auth(operator),
    });
    assert.equal(operatorFile.statusCode, 404);
    const anonymous = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${grant.documentId}/file?objectKey=${objectKey}`,
    });
    assert.equal(anonymous.statusCode, 401);
    const otherTenantFile = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${grant.documentId}/file?objectKey=${objectKey}`,
      headers: auth(outsider),
    });
    assert.equal(otherTenantFile.statusCode, 404);

    const reviewerList = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents`,
      headers: auth(reviewer),
    });
    assert.equal(reviewerList.statusCode, 200);
    const reviewerItems = reviewerList.json() as Array<Record<string, unknown>>;
    assert.equal(reviewerItems[0]?.contentType, "image/png");
    assert.equal(reviewerItems[0]?.byteSize, png.length);
    assert.equal(reviewerList.body.includes(documentNumber), false);
    assert.equal(reviewerList.body.includes(objectKey), false);

    const preview = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${grant.documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.headers["cache-control"], "no-store");
    assert.equal(preview.headers["content-type"], "image/png");
    assert.equal(preview.headers["content-disposition"], 'attachment; filename="document.png"');
    assert.equal(Buffer.compare(preview.rawPayload, png), 0);

    const profile = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}`,
      headers: auth(operator),
    });
    assert.equal(profile.statusCode, 200);
    assert.equal(profile.body.includes(objectKey), false);
    assert.equal(profile.body.includes(documentNumber), false);

    const audits = await admin.query<{ action: string; metadata: string }>(
      `SELECT action, metadata::text AS metadata
       FROM app.audit_events
       WHERE entity_id = $1 AND action = 'document_read'`,
      [grant.documentId],
    );
    assert.equal(audits.rows.length, 1);
    assert.equal(audits.rows[0]?.metadata.includes(documentNumber), false);
    assert.equal(audits.rows[0]?.metadata.includes(objectKey), false);

    const rejectedReview = await cleanApp.inject({
      method: "POST",
      url: `/customers/${customer}/documents/${grant.documentId}/review`,
      headers: { ...auth(reviewer), "content-type": "application/json" },
      payload: { decision: "REJECTED" },
    });
    assert.equal(rejectedReview.statusCode, 200);
    const afterReject = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${grant.documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(afterReject.statusCode, 404);
    const reviewAudit = await admin.query<{ metadata: string }>(
      `SELECT metadata::text AS metadata FROM app.audit_events
       WHERE entity_id = $1 AND action = 'document_review'`,
      [grant.documentId],
    );
    assert.equal(reviewAudit.rows[0]?.metadata, '{"decision": "REJECTED"}');

    const replacement = await openUpload(
      cleanApp,
      {
        documentType: "PASSPORT",
        issuingCountry: "US",
        expiryDate: "2030-12-31",
        fileName: "passport-2.png",
        contentType: "image/png",
        byteSize: png.length,
      },
      grant.documentId,
    );
    assert.equal(replacement.statusCode, 200);
    const next = replacement.json() as { documentId: string; uploadToken: string };
    const replaced = await sendBytes(cleanApp, next.uploadToken, png, "image/png");
    assert.equal(replaced.statusCode, 200);
    const versions = await admin.query<{ id: string; previous_document_id: string | null }>(
      `SELECT id, previous_document_id
       FROM app.customer_documents
       WHERE customer_id = $1
       ORDER BY created_at`,
      [customer],
    );
    assert.equal(versions.rows.length, 2);
    assert.equal(versions.rows[0]?.id, grant.documentId);
    assert.equal(versions.rows[0]?.previous_document_id, null);
    assert.equal(versions.rows[1]?.previous_document_id, grant.documentId);
    const nextFile = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${next.documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(nextFile.statusCode, 200);

    const badScan = await openUpload(rejectedApp, {
      documentType: "NATIONAL_ID",
      issuingCountry: "US",
      fileName: "id.png",
      contentType: "image/png",
      byteSize: png.length,
    });
    const badGrant = badScan.json() as { documentId: string; uploadToken: string };
    const rejectedUpload = await sendBytes(rejectedApp, badGrant.uploadToken, png, "image/png");
    assert.equal((rejectedUpload.json() as { scanStatus: string }).scanStatus, "REJECTED");
    const rejectedPreview = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${badGrant.documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(rejectedPreview.statusCode, 404);
    const pendingReview = await cleanApp.inject({
      method: "POST",
      url: `/customers/${customer}/documents/${badGrant.documentId}/review`,
      headers: { ...auth(reviewer), "content-type": "application/json" },
      payload: { decision: "APPROVED" },
    });
    assert.equal(pendingReview.statusCode, 409);

    const waiting = await openUpload(unavailableApp, {
      documentType: "OTHER",
      issuingCountry: "US",
      fileName: "note.png",
      contentType: "image/png",
      byteSize: png.length,
    });
    const waitingGrant = waiting.json() as { documentId: string; uploadToken: string };
    const unscanned = await sendBytes(unavailableApp, waitingGrant.uploadToken, png, "image/png");
    assert.equal((unscanned.json() as { scanStatus: string }).scanStatus, "PENDING");
    const unscannedPreview = await cleanApp.inject({
      method: "GET",
      url: `/customers/${customer}/documents/${waitingGrant.documentId}/file`,
      headers: auth(reviewer),
    });
    assert.equal(unscannedPreview.statusCode, 404);
    const rescanned = await cleanApp.inject({
      method: "POST",
      url: `/customers/${customer}/documents/${waitingGrant.documentId}/scan`,
      headers: auth(operator),
    });
    assert.equal(rescanned.statusCode, 200);
    assert.equal((rescanned.json() as { scanStatus: string }).scanStatus, "CLEAN");

    const mismatched = await openUpload(cleanApp, {
      documentType: "OTHER",
      issuingCountry: "US",
      fileName: "photo.jpg",
      contentType: "image/jpeg",
      byteSize: png.length,
    });
    const mismatchedGrant = mismatched.json() as { documentId: string; uploadToken: string };
    const mismatchUpload = await sendBytes(cleanApp, mismatchedGrant.uploadToken, png, "image/png");
    assert.equal((mismatchUpload.json() as { scanStatus: string }).scanStatus, "REJECTED");

    const reused = await sendBytes(cleanApp, grant.uploadToken, png, "image/png");
    assert.equal(reused.statusCode, 404);
    const expiredOpen = await openUpload(cleanApp, {
      documentType: "OTHER",
      issuingCountry: "US",
      fileName: "late.png",
      contentType: "image/png",
      byteSize: png.length,
    });
    const expiredGrant = expiredOpen.json() as { uploadToken: string };
    await admin.query(
      `UPDATE app.document_upload_grants
       SET expires_at = clock_timestamp() - interval '1 minute'
       WHERE btrim(token_hash) = $1`,
      [createHash("sha256").update(expiredGrant.uploadToken).digest("hex")],
    );
    const expired = await sendBytes(cleanApp, expiredGrant.uploadToken, png, "image/png");
    assert.equal(expired.statusCode, 404);

    assert.deepEqual(storage.denyDirect(quarantineBucket, objectKey), { allowed: false });
    assert.deepEqual(storage.denyDirect(finalBucket, objectKey), { allowed: false });

    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL ROLE app_runtime");
      await admin.query(
        "UPDATE app.customer_documents SET scan_status = 'CLEAN' WHERE id = $1",
        [grant.documentId],
      );
      assert.fail("app_runtime updated a document");
    } catch (error) {
      assert.equal((error as { code?: string }).code, "42501");
    } finally {
      await admin.query("ROLLBACK");
    }
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.end();
    await database.disconnect();
    await cleanApp.close();
    await rejectedApp.close();
    await unavailableApp.close();
  }
});
