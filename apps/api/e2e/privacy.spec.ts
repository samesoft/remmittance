import { expect, test } from "@playwright/test";
import { SignJWT } from "jose";
import pg from "pg";

const connectionString = process.env.SCHEMA_TEST_DATABASE_URL;
const secret = process.env.SUPABASE_JWT_SECRET ?? "ci-browser-secret";
const api = "http://127.0.0.1:3001";

const tenant = "a9111111-1111-4111-8111-111111111111";
const branch = "a9111111-1111-4111-8111-111111111201";
const aminaUser = "a9111111-1111-4111-8111-111111111011";
const aminaAuth = "a9111111-1111-4111-8111-111111111012";
const aminaMembership = "a9111111-1111-4111-8111-111111111013";
const bashirUser = "a9111111-1111-4111-8111-111111111021";
const bashirAuth = "a9111111-1111-4111-8111-111111111022";
const bashirMembership = "a9111111-1111-4111-8111-111111111023";
const financeUser = "a9111111-1111-4111-8111-111111111091";
const financeAuth = "a9111111-1111-4111-8111-111111111092";

test.skip(!connectionString, "SCHEMA_TEST_DATABASE_URL is not set");

async function sign(authUserId: string): Promise<string> {
  return new SignJWT({ role: "PLATFORM_FINANCE" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(authUserId)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

async function call(
  path: string,
  token: string,
  init: { method?: string; body?: unknown; key?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (init.body) {
    headers["content-type"] = "application/json";
  }
  if (init.key) {
    headers["idempotency-key"] = init.key;
  }
  const response = await fetch(`${api}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(`${path} ${response.status} ${JSON.stringify(body)}`);
  }
  return { status: response.status, body };
}

test("Maria's history stays with the operator who handled it", async ({ page }) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
    await admin.query(
      `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
       VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO app.main_agents (id, code, name) VALUES ($1, 'harbor-privacy', 'Harbor')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES ($1, $2, 'market', 'Market')`,
      [branch, tenant],
    );
    await admin.query(
      `INSERT INTO app.app_users (id, auth_user_id, display_name) VALUES
         ($1, $2, 'Amina'), ($3, $4, 'Bashir'), ($5, $6, 'Fiona')`,
      [aminaUser, aminaAuth, bashirUser, bashirAuth, financeUser, financeAuth],
    );
    await admin.query(
      `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
         ($1, $3, $4, $5, 'OPERATOR'), ($2, $3, $4, $6, 'OPERATOR')`,
      [aminaMembership, bashirMembership, tenant, branch, aminaUser, bashirUser],
    );
    await admin.query(
      `INSERT INTO app.platform_grants (app_user_id, role) VALUES ($1, 'PLATFORM_FINANCE')`,
      [financeUser],
    );

    const amina = await sign(aminaAuth);
    const bashir = await sign(bashirAuth);
    const fiona = await sign(financeAuth);
    await call(`/main-agents/${tenant}/top-ups`, fiona, {
      method: "POST",
      key: "privacy-top-up",
      body: { amountMinor: 500000, currencyCode: "USD" },
    });

    async function verify(token: string, key: string): Promise<string> {
      const session = await call("/customer-verification-sessions", token, {
        method: "POST",
        body: { purpose: "SEND", e164: "+15551230001", givenName: "Maria", familyName: "Santos" },
      });
      const decision = await call(
        `/customer-verification-sessions/${String(session.body.id)}/fake-decision`,
        token,
        { method: "POST", body: key === "first" ? { decision: "create" } : { decision: "reuse", customerReference: key } },
      );
      return String(decision.body.customerId);
    }

    const maria = await verify(amina, "first");
    const mariaReference = (
      await call(`/customers/${maria}`, amina)
    ).body.customerReference;
    await verify(bashir, String(mariaReference));

    async function commit(token: string, amount: number, key: string): Promise<{ id: string; transferReference: string }> {
      const draft = await call("/transfers", token, {
        method: "POST",
        key: `${key}-draft`,
        body: { senderCustomerId: maria, receiverCustomerId: maria, sourceAmountMinor: amount, feeMinor: 0 },
      });
      const id = String(draft.body.id);
      await call(`/transfers/${id}/review`, token, { method: "POST" });
      await call(`/transfers/${id}/commit`, token, { method: "POST", key: `${key}-commit` });
      return { id, transferReference: String(draft.body.transferReference) };
    }

    const aminaTransfer = await commit(amina, 10000, "amina");
    const bashirTransfer = await commit(bashir, 25000, "bashir");

    await page.goto("/");
    await page.getByLabel("Access token").fill(amina);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/desk");
    await page.goto(`/desk/customers/${maria}`);
    await expect(page.getByRole("heading", { name: "Maria Santos" })).toBeVisible();
    await expect(page.getByText("1 transfer · $100.00")).toBeVisible();
    await expect(page.getByText(aminaTransfer.transferReference)).toBeVisible();
    await expect(page.getByText(bashirTransfer.transferReference)).toHaveCount(0);
    await expect(page.getByText("Bashir")).toHaveCount(0);
    await page.getByLabel("Search your transfers for this person").fill(bashirTransfer.transferReference);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("0 transfers")).toBeVisible();
    await page.goto(`/desk/transfers/${bashirTransfer.id}`);
    await expect(page.getByText("not_found")).toBeVisible();
    await expect(page.getByText(bashirTransfer.transferReference)).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/");
    await page.getByLabel("Access token").fill(bashir);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/desk");
    await page.goto(`/desk/customers/${maria}`);
    await expect(page.getByText("1 transfer · $250.00")).toBeVisible();
    await expect(page.getByText(aminaTransfer.transferReference)).toHaveCount(0);
    await expect(page.getByText("Amina")).toHaveCount(0);
  } finally {
    await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE").catch(() => undefined);
    await admin.end();
  }
});
