import assert from "node:assert/strict";
import test from "node:test";
import { digitPlaceholder, maskNationalDigits, mobileEntry } from "./phone";

test("a country supplies its calling code and the mobile digit groups", () => {
  const kenya = mobileEntry("ke");
  assert.ok(kenya);
  assert.equal(kenya.callingCode, "254");
  assert.equal(kenya.groups.reduce((sum, size) => sum + size, 0), kenya.digitCount);
  assert.equal(maskNationalDigits("712345678".slice(0, kenya.digitCount), kenya.groups).replace(/\D/g, "").length, kenya.digitCount);

  const unitedStates = mobileEntry("US");
  assert.ok(unitedStates);
  assert.equal(unitedStates.callingCode, "1");
  assert.equal(unitedStates.digitCount, 10);
  assert.equal(digitPlaceholder(unitedStates.groups).replace(/[^_]/g, "").length, 10);
  assert.equal(mobileEntry("ZZ"), null);
});
