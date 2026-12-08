import assert from "node:assert/strict";
import test from "node:test";
import { capturePixelSize, splitGivenNames } from "./capture-photo";

test("a phone photo is reduced to a 2000 pixel long edge", () => {
  assert.deepEqual(capturePixelSize(4000, 3000), { width: 2000, height: 1500 });
  assert.deepEqual(capturePixelSize(1000, 3000), { width: 667, height: 2000 });
  assert.deepEqual(capturePixelSize(800, 600), { width: 800, height: 600 });
});

test("a machine-readable given name splits into first and middle names", () => {
  assert.deepEqual(splitGivenNames("ANNA MARIA"), { firstName: "ANNA", middleName: "MARIA" });
  assert.deepEqual(splitGivenNames("Amina"), { firstName: "Amina", middleName: "" });
  assert.deepEqual(splitGivenNames("  Ana   Lucía  "), { firstName: "Ana", middleName: "Lucía" });
});
