import assert from "node:assert/strict";
import test from "node:test";
import { accountUpdateError, newAccountError, signInIdentity, signInWithPassword, workspaceChoices, type WorkspaceChoice } from "./staff-session";
import type { Principal } from "./api";

function principal(input: Partial<Principal> = {}): Principal {
  return {
    appUserId: "app-user",
    authUserId: "auth-user",
    platformRoles: input.platformRoles ?? [],
    memberships: input.memberships ?? [],
  };
}

function membership(role: Principal["memberships"][number]["role"], id?: string): Principal["memberships"][number] {
  const membershipId = id ?? role;
  return {
    id: membershipId,
    mainAgentId: "tenant",
    subAgentId: `branch-${membershipId}`,
    businessName: "Harbor Exchange",
    branchName: "Central Branch",
    role,
  };
}

test("an account update can keep the current password", () => {
  assert.equal(accountUpdateError("user1", "ab", "", ""), "");
  assert.equal(accountUpdateError("user1", "ab", "next", "next"), "");
  assert.equal(accountUpdateError("user1", "", "", ""), "Enter the current password.");
  assert.equal(accountUpdateError("a", "ab", "", ""), "Use 2 to 32 characters: letters, numbers, and . _ -.");
  assert.equal(accountUpdateError("user1", "ab", "next", "other"), "Enter the same password in both fields.");
  assert.equal(accountUpdateError("user1", "ab", "x".repeat(73), "x".repeat(73)), "The password cannot be longer than 72 characters.");
});

test("staff destinations stay on existing routes", () => {
  const samples = [
    principal({ platformRoles: ["PLATFORM_ADMIN"] }),
    principal({ platformRoles: ["PLATFORM_FINANCE"] }),
    principal({ platformRoles: ["PLATFORM_COMPLIANCE"] }),
    principal({ memberships: [membership("MAIN_ADMIN")] }),
    principal({ memberships: [membership("MAIN_AGENT_ADMIN")] }),
    principal({ memberships: [membership("BRANCH_ADMIN")] }),
    principal({ memberships: [membership("SUB_AGENT_ADMIN")] }),
    principal({ memberships: [membership("OPERATOR")] }),
    principal({ memberships: [membership("DOCUMENT_REVIEWER")] }),
    principal(),
  ];
  const allowed = new Set(["/platform/company", "/platform/customers", "/agent", "/branch", "/desk", "/desk/funding"]);
  for (const sample of samples) {
    for (const choice of workspaceChoices(sample)) {
      assert.equal(allowed.has(choice.href), true, choice.href);
    }
  }
});

test("an operator opens the desk and not organization setup", () => {
  const choices = workspaceChoices(principal({ memberships: [membership("OPERATOR", "operator-1")] }));
  assert.deepEqual(
    choices.map((choice: WorkspaceChoice) => choice.href),
    ["/desk"],
  );
  assert.equal(choices[0]?.detail, "Harbor Exchange · Central Branch");
  assert.equal(choices[0]?.detail.includes("branch-operator-1"), false);
});

test("compliance opens the customer report for every company", () => {
  const choices = workspaceChoices(principal({ platformRoles: ["PLATFORM_COMPLIANCE"], platformCompanyName: "Northwind Remittance Ltd" }));
  assert.equal(choices.length, 1);
  assert.equal(choices[0]?.kind, "compliance");
  assert.equal(choices[0]?.label, "Compliance");
  assert.equal(choices[0]?.href, "/platform/customers");
  assert.equal(choices[0]?.membershipId, null);
});

test("a platform admin opens organization setup", () => {
  const choices = workspaceChoices(principal({ platformRoles: ["PLATFORM_ADMIN"] }));
  assert.equal(choices[0]?.href, "/platform/company");
  assert.equal(choices[0]?.label, "Organization setup");
});

test("main-agent and branch admins open their management workspaces", () => {
  assert.equal(workspaceChoices(principal({ memberships: [membership("MAIN_ADMIN")] }))[0]?.href, "/agent");
  assert.equal(
    workspaceChoices(principal({ memberships: [membership("BRANCH_ADMIN")] }))[0]?.href,
    "/branch",
  );
});

test("several active workspaces stay selectable", () => {
  const choices = workspaceChoices(
    principal({
      platformRoles: ["PLATFORM_ADMIN"],
      memberships: [membership("OPERATOR", "operator-1"), membership("MAIN_ADMIN", "admin-1")],
    }),
  );
  assert.equal(choices.length, 3);
});

test("a verified user with no membership and no platform role has no workspace", () => {
  assert.deepEqual(workspaceChoices(principal()), []);
});

test("a username signs in as the platform staff address", () => {
  assert.equal(signInIdentity(" Platform.Admin "), "platform.admin@staff.remit.local");
  assert.equal(signInIdentity("person@example.com"), "person@example.com");
});

test("a new account needs a username and a matching password", () => {
  assert.equal(newAccountError("hassan", "ab", "ab"), "");
  assert.equal(newAccountError("hassan", "hassan", "hassan"), "");
  assert.equal(newAccountError("user@gmail.com", "ab", "ab"), "Use 2 to 32 characters: letters, numbers, and . _ -.");
  assert.equal(newAccountError("hassan", "temporary-pass", "other-pass"), "Enter the same password in both fields.");
  assert.equal(newAccountError("hassan", "", ""), "Enter a password.");
  assert.equal(newAccountError("hassan", "x".repeat(73), "x".repeat(73)), "The password cannot be longer than 72 characters.");
});

test("a rejected password stays a generic credential error", async () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const previousFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://auth.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "public-anon";
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error_description: "Invalid login credentials", access_token: "secret-token" }), {
      status: 400,
    });
  try {
    const result = await signInWithPassword("person@example.com", "wrong-password");
    assert.deepEqual(result, { ok: false, reason: "invalid_credentials" });
    assert.equal(JSON.stringify(result).includes("secret-token"), false);
    assert.equal(JSON.stringify(result).includes("wrong-password"), false);
  } finally {
    globalThis.fetch = previousFetch;
    process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
  }
});

test("a password grant returns only the access token to the caller", async () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const previousFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://auth.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "public-anon";
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "http://auth.test/auth/v1/token?grant_type=password");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("apikey"), "public-anon");
    assert.equal(headers.get("authorization"), null);
    const sent = JSON.parse(String(init?.body)) as { email?: string; password?: string };
    assert.equal(sent.email, "person@example.com");
    assert.equal(sent.password, "chosen-password");
    return new Response(JSON.stringify({ access_token: "session-token" }), { status: 200 });
  };
  try {
    const result = await signInWithPassword("person@example.com", "chosen-password");
    assert.deepEqual(result, { ok: true, accessToken: "session-token" });
  } finally {
    globalThis.fetch = previousFetch;
    process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
  }
});
