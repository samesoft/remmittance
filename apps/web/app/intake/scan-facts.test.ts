import assert from "node:assert/strict";
import test from "node:test";
import { documentFacts } from "./scan-facts";

test("a scanned document lists its number and country, and omits a missing state or expiry", () => {
  assert.deepEqual(documentFacts({
    documentType: "PASSPORT",
    firstName: "Amina",
    middleName: "Marie",
    lastName: "Hassan",
    documentNumber: "L898902C3",
    issuingCountry: "CA",
    issuingState: "",
    expiry: "",
    countryName: (code) => (code === "CA" ? "Canada" : code),
  }), [
    { label: "First name", value: "Amina" },
    { label: "Middle name", value: "Marie" },
    { label: "Last name", value: "Hassan" },
    { label: "Document type", value: "Passport" },
    { label: "Document number", value: "L898902C3" },
    { label: "Issued country", value: "Canada" },
  ]);
});

test("a state and an expiry date appear only when the document has them", () => {
  const labels = documentFacts({
    documentType: "NATIONAL_ID",
    firstName: "Samir",
    middleName: "",
    lastName: "",
    documentNumber: "",
    issuingCountry: "",
    issuingState: "California",
    expiry: "2030-01-02",
    countryName: (code) => code,
  }).map((fact) => fact.label);
  assert.deepEqual(labels, ["First name", "Last name", "Document type", "Document number", "Issued country", "Issuing region", "Expiry date"]);
});
