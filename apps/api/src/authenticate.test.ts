import assert from "node:assert/strict";
import test from "node:test";
import type { AuthorizationRepository } from "@remit/db";
import { SignJWT } from "jose";
import { createRequestAuthenticator } from "./authenticate";
import { buildApp } from "./server";

const secret = "unit-test-jwt-secret";
const authUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function sign(
  subject: string,
  overrides?: { secret?: string; audience?: string; expirationTime?: string | number },
): Promise<string> {
  const key = new TextEncoder().encode(overrides?.secret ?? secret);
  return new SignJWT({
    role: "PLATFORM_FINANCE",
    app_metadata: { role: "PLATFORM_FINANCE" },
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setAudience(overrides?.audience ?? "authenticated")
    .setIssuedAt()
    .setExpirationTime(overrides?.expirationTime ?? "10m")
    .sign(key);
}

function appWithLookup(loadPrincipal: () => Promise<{ status: "unknown" }>) {
  return buildApp({
    checkDatabase: async () => true,
    authenticate: createRequestAuthenticator({
      secret,
      loadPrincipal: async () => loadPrincipal(),
    }),
    authorization: unusedAuthorization(),
  });
}

function unusedAuthorization(): AuthorizationRepository {
  return new Proxy({} as AuthorizationRepository, {
    get() {
      throw new Error("authorization repository was called");
    },
  });
}

test("invalid tokens are rejected before a principal lookup", async () => {
  let lookups = 0;
  const app = appWithLookup(async () => {
    lookups += 1;
    return { status: "unknown" };
  });

  try {
    const missing = await app.inject({ method: "GET", url: "/me" });
    assert.equal(missing.statusCode, 401);
    assert.deepEqual(missing.json(), { error: "unauthorized" });

    const malformed = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: "Bearer not-a-token" },
    });
    assert.equal(malformed.statusCode, 401);

    const wrongSecret = await sign(authUserId, { secret: "other-secret" });
    const forged = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${wrongSecret}` },
    });
    assert.equal(forged.statusCode, 401);

    const expired = await sign(authUserId, {
      expirationTime: Math.floor(Date.now() / 1000) - 60,
    });
    const stale = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${expired}` },
    });
    assert.equal(stale.statusCode, 401);

    const wrongAudience = await sign(authUserId, { audience: "anon" });
    const audience = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${wrongAudience}` },
    });
    assert.equal(audience.statusCode, 401);
    assert.equal(lookups, 0);
  } finally {
    await app.close();
  }
});

test("a platform role claim does not authorize a user with no app row", async () => {
  const app = appWithLookup(async () => ({ status: "unknown" }));
  try {
    const token = await sign(authUserId);
    const response = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.statusCode, 403);
    assert.deepEqual(response.json(), { error: "forbidden" });
    assert.equal(response.body.includes("PLATFORM_FINANCE"), false);
  } finally {
    await app.close();
  }
});
