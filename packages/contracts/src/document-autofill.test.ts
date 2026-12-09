import assert from "node:assert/strict";
import test from "node:test";
import { emptyCustomerProfile, suggestProfile, type CustomerProfile, type DocumentReading } from "./document-autofill";

test("an issuing authority leaves residence state, city, and country blank", () => {
  const suggestion = suggestProfile({
    documentType: "PASSPORT",
    status: "extracted",
    fields: [
      { key: "given_names", value: "ANNA MARIA", source: "printed_text" },
      { key: "surname", value: "ERIKSSON", source: "passport_mrz" },
      { key: "issuing_authority", value: "OTTAWA", source: "printed_text" },
      { key: "issuing_state", value: "OTTAWA", source: "printed_text" },
      { key: "issuing_country", value: "CA", source: "printed_text" },
      { key: "nationality", value: "CAN", source: "printed_text" },
      { key: "place_of_birth", value: "OTTAWA", source: "printed_text" },
    ],
  }, emptyCustomerProfile());
  assert.equal(suggestion.profile.residenceState, null);
  assert.equal(suggestion.profile.residenceRegion, null);
  assert.equal(suggestion.profile.residenceCountry, null);
  assert.equal(suggestion.profile.nationality, null);
  assert.equal(suggestion.document.issuingRegion, null);
  assert.equal(suggestion.document.issuingAuthority, "OTTAWA");
  assert.equal(suggestion.document.issuingCountry, "CA");
});

test("a missing middle name stays blank", () => {
  const suggestion = suggestProfile(passport([
    { key: "given_names", value: "LENA", source: "printed_text" },
    { key: "surname", value: "BERG", source: "passport_mrz" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.profile.givenName, "LENA");
  assert.equal(suggestion.profile.middleName, null);
  assert.equal(suggestion.profile.familyName, "BERG");
});

test("a multiword given name is not silently split", () => {
  const suggestion = suggestProfile(passport([
    { key: "given_names", value: "MARY ANN", source: "printed_text" },
    { key: "given_names", value: "MARY ANN", source: "passport_mrz" },
    { key: "surname", value: "ERIKSSON", source: "passport_mrz" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.profile.givenName, "MARY ANN");
  assert.equal(suggestion.profile.middleName, null);
  assert.equal(suggestion.needsReview, false);
});

test("a one-letter machine disagreement keeps the printed given name for review", () => {
  const suggestion = suggestProfile(passport([
    { key: "given_names", value: "MARIAM", source: "printed_text" },
    { key: "given_names", value: "MARIAN", source: "passport_mrz" },
    { key: "surname", value: "HASSAN", source: "printed_text" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.profile.givenName, "MARIAM");
  assert.equal(suggestion.profile.middleName, null);
  assert.equal(suggestion.needsReview, true);
  assert.equal(suggestion.conflicts.some((conflict) => conflict.key === "given_names"), false);
});

test("an accented printed given name is not replaced by the machine spelling", () => {
  const suggestion = suggestProfile(passport([
    { key: "given_names", value: "José", source: "printed_text" },
    { key: "given_names", value: "JOSE", source: "passport_mrz" },
    { key: "surname", value: "ALVAREZ", source: "printed_text" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.profile.givenName, "José");
  assert.equal(suggestion.needsReview, false);
});

test("a machine-readable given name does not fill the first name when the print is missing", () => {
  const suggestion = suggestProfile(passport([
    { key: "given_names", value: "MARIAM", source: "passport_mrz" },
    { key: "surname", value: "HASSAN", source: "printed_text" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.profile.givenName, null);
  assert.equal(suggestion.needsReview, true);
});

test("conflicting document numbers require review and are not chosen", () => {
  const suggestion = suggestProfile(passport([
    { key: "document_number", value: "L898902C3", source: "passport_mrz" },
    { key: "document_number", value: "L898902C8", source: "printed_text" },
    { key: "given_names", value: "ANNA MARIA", source: "printed_text" },
    { key: "surname", value: "ERIKSSON", source: "passport_mrz" },
  ]), emptyCustomerProfile());
  assert.equal(suggestion.needsReview, true);
  assert.equal(suggestion.document.documentNumber, null);
  assert.equal(suggestion.conflicts[0]?.key, "document_number");
  assert.equal(suggestion.profile.givenName, "ANNA MARIA");
});

test("a failed scan cannot overwrite an existing verified customer", () => {
  const existing: CustomerProfile = {
    verified: true,
    givenName: "Amina",
    middleName: null,
    familyName: "Hassan",
    dateOfBirth: "1992-01-20",
    residenceCountry: "CA",
    residenceRegion: "Toronto",
    residenceState: "Ontario",
    nationality: "CA",
  };
  const suggestion = suggestProfile({
    documentType: "PASSPORT",
    status: "failed",
    fields: [
      { key: "given_names", value: "OTHER", source: "printed_text" },
      { key: "surname", value: "PERSON", source: "printed_text" },
      { key: "issuing_authority", value: "OTTAWA", source: "printed_text" },
      { key: "document_number", value: "ZZ000000", source: "printed_text" },
    ],
  }, existing);
  assert.deepEqual(suggestion.profile, existing);
  assert.equal(suggestion.document.documentNumber, null);
  assert.equal(suggestion.document.issuingAuthority, null);
  assert.equal(suggestion.needsReview, false);
});

function passport(fields: DocumentReading["fields"]): DocumentReading {
  return { documentType: "PASSPORT", status: "extracted", fields };
}
