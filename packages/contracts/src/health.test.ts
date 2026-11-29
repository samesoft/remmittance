import assert from "node:assert/strict";
import test from "node:test";
import { healthLiveResponseSchema, healthReadyResponseSchema } from "./health";

test("health schemas accept the module 1 responses", () => {
  assert.deepEqual(healthLiveResponseSchema.parse({ status: "live" }), {
    status: "live",
  });
  assert.deepEqual(healthReadyResponseSchema.parse({ status: "ready" }), {
    status: "ready",
  });
  assert.deepEqual(
    healthReadyResponseSchema.parse({ status: "unavailable" }),
    { status: "unavailable" },
  );
});

test("health schemas reject extra status values", () => {
  assert.equal(healthLiveResponseSchema.safeParse({ status: "ready" }).success, false);
  assert.equal(
    healthReadyResponseSchema.safeParse({ status: "live", error: "postgresql://secret" })
      .success,
    false,
  );
});
