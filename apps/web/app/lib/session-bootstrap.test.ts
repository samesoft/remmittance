import assert from "node:assert/strict";
import test from "node:test";
import { loadCurrentPrincipal } from "./session-bootstrap";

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
    const first = loadCurrentPrincipal("token-a");
    const second = loadCurrentPrincipal("token-a");
    const [a, b] = await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(a.shared, false);
    assert.equal(b.shared, true);
    assert.equal(a.requestId, "req-test");
    assert.equal(a.result.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
