import assert from "node:assert/strict";
import test from "node:test";
import { timezonesForCountry } from "./timezones";

test("a country lists only its own timezones", () => {
  const unitedStates = timezonesForCountry("us");
  const kenya = timezonesForCountry("KE");
  assert.ok(unitedStates.includes("America/New_York"));
  assert.ok(unitedStates.includes("America/Chicago"));
  assert.equal(unitedStates.includes("Africa/Nairobi"), false);
  assert.deepEqual(kenya, ["Africa/Nairobi"]);
  assert.deepEqual(timezonesForCountry(""), []);
  assert.deepEqual(timezonesForCountry("ZZ"), []);
});
