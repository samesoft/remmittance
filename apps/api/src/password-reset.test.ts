import assert from "node:assert/strict";
import test from "node:test";
import { createPasswordReset } from "./password-reset";

test("password reset asks Supabase to email a recovery link and does not send a password", async () => {
  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const reset = createPasswordReset({
    supabaseUrl: "https://auth.example.test",
    serviceRoleKey: "service-role-test",
    fetchImpl: (async (url: string | URL, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: typeof init?.body === "string" ? init.body : "",
        authorization: new Headers(init?.headers).get("authorization") ?? "",
      });
      return new Response(JSON.stringify({ email: "ada@example.com" }), { status: 200 });
    }) as typeof fetch,
  });
  assert.ok(reset);
  assert.equal(await reset.lookupEmail("auth-user"), "ada@example.com");
  assert.equal(await reset.send("ada@example.com"), true);
  assert.equal(calls[0]?.url, "https://auth.example.test/auth/v1/admin/users/auth-user");
  assert.equal(calls[1]?.url, "https://auth.example.test/auth/v1/recover");
  assert.equal(calls[1]?.body, JSON.stringify({ email: "ada@example.com" }));
  assert.equal(calls[1]?.body.includes("password"), false);
  assert.equal(calls[1]?.authorization, "Bearer service-role-test");
});

test("sign-in emails are read for the requested accounts only", async () => {
  const reset = createPasswordReset({
    supabaseUrl: "https://auth.example.test",
    serviceRoleKey: "service-role-test",
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          users: [
            { id: "auth-admin", email: "admin@example.com" },
            { id: "other", email: "other@example.com" },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  assert.ok(reset);
  const emails = await reset.lookupEmails(["auth-admin", ""]);
  assert.equal(emails.get("auth-admin"), "admin@example.com");
  assert.equal(emails.has("other"), false);
});

test("password reset is absent until Supabase is configured", () => {
  assert.equal(createPasswordReset({}), undefined);
});
