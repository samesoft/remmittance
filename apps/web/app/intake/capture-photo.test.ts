import assert from "node:assert/strict";
import test from "node:test";
import { capturePixelSize, splitGivenNames } from "./capture-photo";

test("a phone photo is reduced to a 2000 pixel long edge", () => {
  assert.deepEqual(capturePixelSize(4000, 3000), { width: 2000, height: 1500 });
  assert.deepEqual(capturePixelSize(1000, 3000), { width: 667, height: 2000 });
  assert.deepEqual(capturePixelSize(800, 600), { width: 800, height: 600 });
});

test("a given name stays whole when the document has no middle name", () => {
  assert.deepEqual(splitGivenNames("ABDIAZIZ"), { firstName: "ABDIAZIZ", middleName: "" });
  assert.deepEqual(splitGivenNames("ABDI AZIZ"), { firstName: "ABDI AZIZ", middleName: "" });
  assert.deepEqual(splitGivenNames("  Ana   Lucía  "), { firstName: "Ana Lucía", middleName: "" });
});
