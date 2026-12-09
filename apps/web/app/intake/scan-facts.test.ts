import assert from "node:assert/strict";
import test from "node:test";
import { documentFacts } from "./scan-facts";

test("a scanned document lists its number and country, and omits a missing state or expiry", () => {
  assert.deepEqual(documentFacts({
    documentType: "PASSPORT",
    documentNumber: "P106909XP",
    issuingCountry: "CA",
    issuingState: "",
    expiry: "",
    countryName: (code) => (code === "CA" ? "Canada" : code),
  }), [
    { label: "Document type", value: "Passport" },
    { label: "Document number", value: "P106909XP" },
    { label: "Issued country", value: "Canada" },
  ]);
});

test("a state and an expiry date appear only when the document has them", () => {
  const labels = documentFacts({
    documentType: "NATIONAL_ID",
    documentNumber: "",
    issuingCountry: "",
    issuingState: "California",
    expiry: "2030-01-02",
    countryName: (code) => code,
  }).map((fact) => fact.label);
  assert.deepEqual(labels, ["Document type", "Document number", "Issued country", "State", "Expiry date"]);
});
