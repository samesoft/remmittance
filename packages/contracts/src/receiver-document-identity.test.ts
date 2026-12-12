import assert from "node:assert/strict";
import test from "node:test";
import { payoutReceiverDocumentSchema, receiverDocumentIdentity } from "./documents";

const file = {
  documentType: "NATIONAL_ID" as const,
  issuingCountry: "KE",
  fileName: "id.png",
  contentType: "image/png" as const,
  byteSize: 12,
};

test("the name printed on the document keeps the given, middle, and family parts", () => {
  const identity = receiverDocumentIdentity({ givenName: "  Mary Ann ", middleName: "Wangari", familyName: "Wanjiku" });
  assert.equal(identity.ok, true);
  if (!identity.ok) {
    return;
  }
  assert.equal(identity.value.givenName, "Mary Ann");
  assert.equal(identity.value.middleName, "Wangari");
  assert.equal(identity.value.familyName, "Wanjiku");
  assert.equal(identity.value.recordedLegalName, "Mary Ann Wangari Wanjiku");
  assert.equal(identity.value.recordedLegalName.includes(" "), true);
});

test("a one-word name and a name with digits are not copied onto the customer", () => {
  assert.deepEqual(receiverDocumentIdentity({ givenName: "Amina", familyName: "" }), { ok: false, field: "familyName" });
  assert.deepEqual(receiverDocumentIdentity({ givenName: "J0hn", familyName: "Kamau" }), { ok: false, field: "givenName" });
  assert.equal(receiverDocumentIdentity({ givenName: "José", familyName: "Otieno" }).ok, true);
});

test("a payout document requires the printed name, and a passport still requires an expiry", () => {
  assert.equal(payoutReceiverDocumentSchema.safeParse(file).success, false);
  assert.equal(payoutReceiverDocumentSchema.safeParse({ ...file, givenName: "John", familyName: "Kamau" }).success, true);
  assert.equal(
    payoutReceiverDocumentSchema.safeParse({
      ...file,
      documentType: "PASSPORT",
      givenName: "John",
      familyName: "Kamau",
    }).success,
    false,
  );
});
