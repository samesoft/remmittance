import assert from "node:assert/strict";
import test from "node:test";
import { capturePixelSize, captureUploadPlan, splitGivenNames } from "./capture-photo";

test("a capture that fits the upload limit is sent unchanged", () => {
  assert.equal(captureUploadPlan({ byteSize: 2_400_000, contentType: "image/jpeg" }), "original");
  assert.equal(captureUploadPlan({ byteSize: 900_001, contentType: "image/png" }), "original");
  assert.equal(captureUploadPlan({ byteSize: 10_485_760, contentType: "image/jpeg" }), "original");
});

test("only an image over the upload limit is reduced, and a preview size is not the upload plan", () => {
  assert.equal(captureUploadPlan({ byteSize: 10_485_761, contentType: "image/jpeg" }), "reduce");
  assert.equal(captureUploadPlan({ byteSize: 12_000_000, contentType: "application/pdf" }), "too-large");
  assert.deepEqual(capturePixelSize(4000, 3000, 4000), { width: 4000, height: 3000 });
  assert.deepEqual(capturePixelSize(8000, 6000, 4000), { width: 4000, height: 3000 });
});

test("a given name stays whole when the document has no middle name", () => {
  assert.deepEqual(splitGivenNames("ABDIAZIZ"), { firstName: "ABDIAZIZ", middleName: "" });
  assert.deepEqual(splitGivenNames("MARY ANN"), { firstName: "MARY ANN", middleName: "" });
  assert.deepEqual(splitGivenNames("  José  "), { firstName: "José", middleName: "" });
});
