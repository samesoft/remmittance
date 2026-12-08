import { expect, test, type APIRequestContext } from "@playwright/test";
import { SignJWT } from "jose";
import pg from "pg";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const secret = process.env.SUPABASE_JWT_SECRET ?? "ci-browser-secret";
const api = "http://127.0.0.1:3001";
const tenant = "59111111-1111-4111-8111-111111111111";
const branch = "59111111-1111-4111-8111-111111111201";
const aminaUser = "59111111-1111-4111-8111-111111111011";
const aminaAuth = "59111111-1111-4111-8111-111111111012";
const bashirUser = "59111111-1111-4111-8111-111111111021";
const bashirAuth = "59111111-1111-4111-8111-111111111022";
const makerUser = "59111111-1111-4111-8111-1111111110b1";
const makerAuth = "59111111-1111-4111-8111-1111111110b2";
const reviewerUser = "59111111-1111-4111-8111-111111111091";
const reviewerAuth = "59111111-1111-4111-8111-111111111092";
const maria = "59111111-1111-4111-8111-111111111301";
const nora = "59111111-1111-4111-8111-111111111302";

test.beforeAll(() => {
  if (!connectionString) {
    throw new Error("SCHEMA_TEST_DATABASE_URL is required; browser security tests must not skip");
  }
});

test("the same browser does not keep the previous operator or a cached private response", async ({ page, request }) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled) VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'harbor-browser', 'Harbor Browser')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'market', 'Market')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Amina'), ($3, $4, 'Bashir'), ($5, $6, 'Maker'), ($7, $8, 'Reviewer')`,
      [aminaUser, aminaAuth, bashirUser, bashirAuth, makerUser, makerAuth, reviewerUser, reviewerAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $2, $3, $4, 'OPERATOR'),
         ($5, $2, $3, $6, 'OPERATOR'),
         ($7, $2, $3, $8, 'DOCUMENT_REVIEWER')`,
      [
        "59111111-1111-4111-8111-111111111013", tenant, branch, aminaUser,
        "59111111-1111-4111-8111-111111111023", bashirUser,
        "59111111-1111-4111-8111-111111111093", reviewerUser,
      ],
    );
    await admin.query(`INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`, [makerUser]);
    await admin.query(
      `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
         ($1, $3, 'CUS-MARIA', 'Maria', 'Santos'),
         ($2, $3, 'CUS-NORA', 'Nora', 'Santos')`,
      [maria, nora, tenant],
    );

    const amina = await token(aminaAuth);
    const bashir = await token(bashirAuth);
    const maker = await token(makerAuth);
    const reviewer = await token(reviewerAuth);
    const topped = await request.post(`${api}/main-agents/${tenant}/top-ups`, {
      headers: { authorization: `Bearer ${maker}`, "idempotency-key": "browser-security-top-up" },
      data: { amountMinor: 200000, currencyCode: "USD" },
    });
    expect(topped.ok()).toBeTruthy();
    const created = await serve(request, amina, "create");
    const aminaTransfer = await commit(request, amina, created.customerId, 10000, "browser-amina");
    await serve(request, bashir, created.customerReference);
    const bashirTransfer = await commit(request, bashir, created.customerId, 25000, "browser-bashir");

    await page.goto("/");
    await page.getByLabel("Access token").fill(amina);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/desk");
    await page.goto(`/desk/customers/${created.customerId}`);
    await expect(page.getByRole("heading", { name: "Maria Santos" })).toBeVisible();
    await expect(page.getByText("1 transfer · $100.00")).toBeVisible();
    await expect(page.getByText(aminaTransfer.reference)).toBeVisible();
    await expect(page.getByText(bashirTransfer.reference)).toHaveCount(0);
    await expect(page.getByText("Bashir")).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/");
    const leftover = await page.evaluate(() => sessionStorage.getItem("remit.accessToken"));
    expect(leftover).toBeNull();

    await page.getByLabel("Access token").fill(bashir);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/desk");
    await page.goto(`/desk/customers/${created.customerId}`);
    await expect(page.getByText("1 transfer · $250.00")).toBeVisible();
    await expect(page.getByText(bashirTransfer.reference)).toBeVisible();
    await expect(page.getByText(aminaTransfer.reference)).toHaveCount(0);
    await expect(page.getByText("Amina")).toHaveCount(0);

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const opened = await request.post(`${api}/customers/${created.customerId}/documents`, {
      headers: { authorization: `Bearer ${amina}` },
      data: {
        documentType: "PASSPORT",
        issuingCountry: "US",
        expiryDate: "2030-12-31",
        fileName: "document.png",
        contentType: "image/png",
        byteSize: png.length,
      },
    });
    expect(opened.ok()).toBeTruthy();
    const document = (await opened.json()) as { documentId: string; uploadToken: string };
    const stored = await request.put(`${api}/document-uploads`, {
      headers: {
        authorization: `Bearer ${amina}`,
        "content-type": "image/png",
        "upload-token": document.uploadToken,
      },
      data: png,
    });
    expect(stored.ok()).toBeTruthy();
    const file = await page.evaluate(async (input) => {
      const response = await fetch(input.url, {
        headers: { authorization: `Bearer ${input.token}` },
        cache: "force-cache",
      });
      return { status: response.status, cacheControl: response.headers.get("cache-control") };
    }, { url: `${api}/customers/${created.customerId}/documents/${document.documentId}/file`, token: reviewer });
    expect(file.status).toBe(200);
    expect(file.cacheControl).toBe("no-store");

    const cached = await page.evaluate(async (input) => {
      const response = await fetch(input.url, {
        headers: { authorization: `Bearer ${input.token}` },
        cache: "force-cache",
      });
      return response.text();
    }, { url: `${api}/customers/${created.customerId}/transfers`, token: amina });
    const fresh = await page.evaluate(async (input) => {
      const response = await fetch(input.url, {
        headers: { authorization: `Bearer ${input.token}` },
        cache: "no-store",
      });
      return { cacheControl: response.headers.get("cache-control"), body: await response.text() };
    }, { url: `${api}/customers/${created.customerId}/transfers`, token: amina });
    expect(fresh.body).toContain(aminaTransfer.reference);
    expect(fresh.body).not.toContain(bashirTransfer.reference);
    expect(cached).not.toContain(bashirTransfer.reference);
    expect(cached).toContain(aminaTransfer.reference);
    expect(fresh.cacheControl).toBe("no-store");
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await admin.end();
  }
});

async function token(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

async function serve(
  request: APIRequestContext,
  accessToken: string,
  decision: "create" | string,
): Promise<{ customerId: string; customerReference: string }> {
  const session = await request.post(`${api}/customer-verification-sessions`, {
    headers: { authorization: `Bearer ${accessToken}` },
    data: { purpose: "SEND", e164: "+15551230020", givenName: "Maria", familyName: "Santos" },
  });
  expect(session.ok()).toBeTruthy();
  const id = ((await session.json()) as { id: string }).id;
  const approved = await request.post(`${api}/customer-verification-sessions/${id}/fake-decision`, {
    headers: { authorization: `Bearer ${accessToken}` },
    data: decision === "create" ? { decision: "create" } : { decision: "reuse", customerReference: decision },
  });
  expect(approved.ok()).toBeTruthy();
  return (await approved.json()) as { customerId: string; customerReference: string };
}

async function commit(
  request: APIRequestContext,
  accessToken: string,
  senderId: string,
  amount: number,
  key: string,
): Promise<{ reference: string }> {
  const draft = await request.post(`${api}/transfers`, {
    headers: { authorization: `Bearer ${accessToken}`, "idempotency-key": `${key}-draft` },
    data: { senderCustomerId: senderId, receiverCustomerId: nora, sourceAmountMinor: amount, feeMinor: 0 },
  });
  expect(draft.ok()).toBeTruthy();
  const body = (await draft.json()) as { id: string; transferReference: string };
  const review = await request.post(`${api}/transfers/${body.id}/review`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  expect(review.ok()).toBeTruthy();
  const committed = await request.post(`${api}/transfers/${body.id}/commit`, {
    headers: { authorization: `Bearer ${accessToken}`, "idempotency-key": `${key}-commit` },
  });
  expect(committed.ok()).toBeTruthy();
  return { reference: body.transferReference };
}

