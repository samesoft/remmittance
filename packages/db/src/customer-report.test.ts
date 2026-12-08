import assert from "node:assert/strict";
import test from "node:test";
import { prepareCustomerEdit, prepareCustomerReport, presentCustomerDocuments } from "./customer-report";

test("a name search uses the start of the first or last name", () => {
  const prepared = prepareCustomerReport({ name: "Hassan" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.deepEqual(prepared.value.name, { kind: "either", prefix: "hassan" });
  }
});

test("two names match the start of the first name and the last name", () => {
  const prepared = prepareCustomerReport({ name: "Amina Hassan" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.deepEqual(prepared.value.name, { kind: "both", given: "amina", family: "hassan" });
  }
});

test("a one-letter name is rejected so the report does not scan every customer", () => {
  const prepared = prepareCustomerReport({ name: "A" });
  assert.deepEqual(prepared, { status: "invalid", field: "name" });
});

test("a mobile search matches the start of the number", () => {
  const prepared = prepareCustomerReport({ mobile: "1612 229" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.equal(prepared.value.mobilePrefix, "+1612229%");
  }
});

test("a short mobile number is rejected", () => {
  const prepared = prepareCustomerReport({ mobile: "12" });
  assert.deepEqual(prepared, { status: "invalid", field: "mobile" });
});

test("a country filter is a two-letter code", () => {
  const prepared = prepareCustomerReport({ country: "ke" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.equal(prepared.value.country, "KE");
  }
  assert.deepEqual(prepareCustomerReport({ country: "Kenya" }), { status: "invalid", field: "country" });
});

test("a missing-document list is an explicit flag", () => {
  const prepared = prepareCustomerReport({ missing: "1" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.equal(prepared.value.missingDocument, true);
  }
  const blank = prepareCustomerReport({});
  assert.equal(blank.status, "ok");
  if (blank.status === "ok") {
    assert.equal(blank.value.missingDocument, false);
  }
  assert.deepEqual(prepareCustomerReport({ missing: "yes" }), { status: "invalid", field: "missing" });
});

test("a document list keeps an unreviewed record and drops the file", () => {
  const listed = presentCustomerDocuments([
    {
      id: "a6111111-1111-4111-8111-111111111501",
      documentType: "PASSPORT",
      issuingCountry: "ke",
      issueDate: "2020-01-02",
      expiryDate: null,
      maskedNumber: "····5678",
      documentNumber: "AB12CD5678",
      objectKey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      fileName: "passport.pdf",
      sha256: "b".repeat(64),
      contentType: "image/jpeg",
      byteSize: 12,
      storageBucket: "final",
      scanStatus: "CLEAN",
      reviewStatus: "UNREVIEWED",
      recordedLegalName: "Amina Hassan",
      singleNameReview: false,
      previousDocumentId: null,
      isActive: true,
      createdAt: "2026-01-04T00:00:00.000Z",
    },
    {
      id: "a6111111-1111-4111-8111-111111111502",
      documentType: "NATIONAL_ID",
      issuingCountry: "US",
      issueDate: null,
      expiryDate: null,
      maskedNumber: "····1001",
      scanStatus: "PENDING",
      reviewStatus: "PENDING",
      recordedLegalName: "Sahra Wahelie",
      singleNameReview: false,
      previousDocumentId: null,
      createdAt: "2026-02-04T00:00:00.000Z",
    },
    {
      id: "not-a-document",
      documentType: "PASSPORT",
      issuingCountry: "KE",
      maskedNumber: "AB12CD5678",
      scanStatus: "CLEAN",
      reviewStatus: "APPROVED",
    },
  ]);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.reviewStatus, "UNREVIEWED");
  assert.equal(listed[0]?.issuingCountry, "KE");
  assert.equal(listed[0]?.issueDate, "2020-01-02");
  assert.equal(listed[0]?.maskedNumber, "····5678");
  assert.equal(listed[0]?.recordedLegalName, "Amina Hassan");
  assert.equal(listed[0]?.isActive, true);
  const encoded = JSON.stringify(listed);
  assert.equal(encoded.includes("AB12CD5678"), false);
  assert.equal(encoded.includes("objectKey"), false);
  assert.equal(encoded.includes("passport.pdf"), false);
  assert.equal(encoded.includes("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), false);
});

test("editing a customer requires a name and a country", () => {
  assert.deepEqual(
    prepareCustomerEdit({ givenName: "Sahra", middleName: "", familyName: "Wahelie", residenceCountry: "so" }),
    { status: "ok", value: { givenName: "Sahra", middleName: null, familyName: "Wahelie", residenceCountry: "SO" } },
  );
  assert.deepEqual(
    prepareCustomerEdit({ givenName: "Sahra", middleName: null, familyName: "Wahelie", residenceCountry: "" }),
    { status: "invalid", field: "residenceCountry" },
  );
  assert.deepEqual(
    prepareCustomerEdit({ givenName: " ", middleName: null, familyName: "Wahelie", residenceCountry: "SO" }),
    { status: "invalid", field: "givenName" },
  );
});
