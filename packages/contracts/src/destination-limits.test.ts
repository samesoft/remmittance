import assert from "node:assert/strict";
import test from "node:test";
import { destinationLimitDecision, destinationLimitSaveSchema, destinationMonthlyDecision } from "./destination-limits";

test("a destination limit compares the principal and waits only when the amount is greater", () => {
  assert.equal(destinationLimitDecision(10_000, null), "CONTINUE");
  assert.equal(destinationLimitDecision(10_000, 10_000), "CONTINUE");
  assert.equal(destinationLimitDecision(10_001, 10_000), "REQUIRE_MAIN_AGENT");
  assert.equal(destinationLimitDecision(9_999, 10_000), "CONTINUE");
});

test("a saved limit is a positive USD minor amount for one country", () => {
  assert.equal(destinationLimitSaveSchema.safeParse({ countryCode: "ke", limitMinor: 150000 }).success, true);
  assert.equal(destinationLimitSaveSchema.safeParse({ countryCode: "KE", limitMinor: 0 }).success, false);
  assert.equal(destinationLimitSaveSchema.safeParse({ countryCode: "KEN", limitMinor: 100 }).success, false);
  assert.equal(
    destinationLimitSaveSchema.safeParse({ countryCode: "GB", limitMinor: 30000, monthlyLimitMinor: 100000 }).success,
    true,
  );
  assert.equal(
    destinationLimitSaveSchema.safeParse({ countryCode: "GB", limitMinor: 30000, monthlyLimitMinor: null }).success,
    true,
  );
  assert.equal(
    destinationLimitSaveSchema.safeParse({ countryCode: "GB", limitMinor: 30000, monthlyLimitMinor: 0 }).success,
    false,
  );
});

test("a monthly destination cap waits only when this destination's counted total is greater", () => {
  assert.equal(destinationMonthlyDecision(20_000, 80_000, 100_000), "CONTINUE");
  assert.equal(destinationMonthlyDecision(20_000, 80_001, 100_000), "REQUIRE_MAIN_AGENT");
  assert.equal(destinationMonthlyDecision(20_000, 0, null), "CONTINUE");
  assert.equal(destinationMonthlyDecision(30_001, 0, 100_000), "CONTINUE");
});
