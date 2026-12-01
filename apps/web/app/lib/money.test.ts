import assert from "node:assert/strict";
import test from "node:test";
import { formatMinorUnits, toMinorUnits } from "./money";

test("decimal money converts with the currency exponent", () => {
  assert.equal(toMinorUnits("10.50", 2), "1050");
  assert.equal(toMinorUnits("10.5", 2), "1050");
  assert.equal(toMinorUnits("10", 0), "10");
  assert.equal(toMinorUnits("1.234", 3), "1234");
  assert.equal(toMinorUnits("10.505", 2), null);
  assert.equal(toMinorUnits("0", 2), null);
  assert.equal(toMinorUnits("10.50", 2)?.includes("."), false);
});

test("display uses the minor units without a binary fraction", () => {
  assert.equal(formatMinorUnits("1050", 2, "USD"), "USD 10.50");
  assert.equal(formatMinorUnits("10", 0, "JPY"), "JPY 10");
});
