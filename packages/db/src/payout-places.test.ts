import assert from "node:assert/strict";
import test from "node:test";
import { payoutPlaces } from "./payout-places";

test("payout countries come from agents, and a country lists each distinct city once", () => {
  const places = payoutPlaces([
    { country: "ke", city: "Nairobi" },
    { country: "KE", city: " Mombasa " },
    { country: "KE", city: "Nairobi" },
    { country: "US", city: "New York" },
    { country: "", city: "Paris" },
    { country: "GB", city: " " },
  ]);
  assert.deepEqual(places, [
    { code: "GB", cities: [] },
    { code: "KE", cities: ["Mombasa", "Nairobi"] },
    { code: "US", cities: ["New York"] },
  ]);
});
