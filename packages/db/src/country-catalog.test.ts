import assert from "node:assert/strict";
import test from "node:test";
import { knownCountryName } from "./country-catalog";

test("a country code is a real region", () => {
  assert.equal(knownCountryName("ke"), "Kenya");
  assert.equal(knownCountryName("US"), "United States");
  assert.equal(knownCountryName("DE"), "Germany");
  assert.equal(knownCountryName("DD"), null);
  assert.equal(knownCountryName("GB"), "United Kingdom");
  assert.equal(knownCountryName("UK"), null);
  assert.equal(knownCountryName("EU"), null);
  assert.equal(knownCountryName("ZZ"), null);
  assert.equal(knownCountryName("Kenya"), null);
});
