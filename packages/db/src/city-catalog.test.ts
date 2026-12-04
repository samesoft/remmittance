import assert from "node:assert/strict";
import test from "node:test";
import { cityName, knownTimezone } from "./city-catalog";

test("a city name and timezone are stored only when they are real", () => {
  assert.equal(cityName("  New   York  "), "New York");
  assert.equal(cityName(" "), null);
  assert.equal(cityName("a".repeat(81)), null);
  assert.equal(knownTimezone("Africa/Nairobi"), "Africa/Nairobi");
  assert.equal(knownTimezone("America/New_York"), "America/New_York");
  assert.equal(knownTimezone("Not/AZone"), null);
  assert.equal(knownTimezone("africa/nairobi"), null);
});
