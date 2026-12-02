import assert from "node:assert/strict";
import test from "node:test";
import { requestUntilSettled, transientApiStatus, type ApiResult } from "./api";

test("a dropped connection and a server error are retried", () => {
  assert.equal(transientApiStatus(0), true);
  assert.equal(transientApiStatus(500), true);
  assert.equal(transientApiStatus(401), false);
  assert.equal(transientApiStatus(403), false);
});

test("session restore stops when the API answers", async () => {
  const statuses = [0, 500, 200];
  const waits: number[] = [];
  const result = await requestUntilSettled(
    async () => {
      const status = statuses.shift() ?? 200;
      return status === 200
        ? ({ ok: true, status, data: "ready" } satisfies ApiResult<string>)
        : ({ ok: false, status, error: "unavailable" } satisfies ApiResult<string>);
    },
    8,
    async (ms) => {
      waits.push(ms);
    },
  );
  assert.deepEqual(result, { ok: true, status: 200, data: "ready" });
  assert.deepEqual(waits, [400, 600]);
});

test("a rejected sign-in is not retried", async () => {
  let calls = 0;
  const result = await requestUntilSettled(async () => {
    calls += 1;
    return { ok: false, status: 401, error: "unauthorized" };
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 401);
});
