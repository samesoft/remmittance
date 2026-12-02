import assert from "node:assert/strict";
import test from "node:test";
import { accessTokenExpired, loadCurrentPrincipal, resetPrincipalLoad } from "./session-bootstrap";

function unsignedJwt(exp: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "00000000-0000-4000-8000-000000000001", exp })).toString(
    "base64url",
  );
  return `${header}.${payload}.`;
}

test("accessTokenExpired reads the JWT exp claim", () => {
  assert.equal(accessTokenExpired(unsignedJwt(Math.floor(Date.now() / 1000) + 60)), false);
  assert.equal(accessTokenExpired(unsignedJwt(Math.floor(Date.now() / 1000) - 60)), true);
  assert.equal(accessTokenExpired("not-a-jwt"), true);
});

test("expired tokens do not call fetch", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    const load = await loadCurrentPrincipal(unsignedJwt(Math.floor(Date.now() / 1000) - 10));
    assert.equal(calls, 0);
    assert.equal(load.result.ok, false);
    if (!load.result.ok) {
      assert.equal(load.result.status, 401);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadCurrentPrincipal shares one in-flight /me", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return new Response(JSON.stringify({ appUserId: "a", authUserId: "b", platformRoles: [], memberships: [] }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-request-id": "req-test",
        "x-me-duration-ms": "12",
        "x-membership-duration-ms": "9",
      },
    });
  }) as typeof fetch;
  try {
    resetPrincipalLoad();
    const token = unsignedJwt(Math.floor(Date.now() / 1000) + 120);
    const first = loadCurrentPrincipal(token);
    const second = loadCurrentPrincipal(token);
    const [a, b] = await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(a.shared, false);
    assert.equal(b.shared, true);
    assert.equal(a.requestId, "req-test");
    assert.equal(a.result.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
    resetPrincipalLoad();
  }
});
