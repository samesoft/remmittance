import assert from "node:assert/strict";
import test from "node:test";
import { readDocumentText } from "./document-text";

const passport = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
].join("\n");

test("a passport machine-readable zone fills the name and date of birth", () => {
  const read = readDocumentText(passport);
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "surname"), "ERIKSSON");
  assert.equal(value(read, "given_names"), "ANNA MARIA");
  assert.equal(value(read, "date_of_birth"), "1974-08-12");
  assert.equal(value(read, "document_number"), "L898902C3");
  assert.equal(value(read, "expiry"), "2012-04-15");
});

test("labeled identity lines fill the name and date of birth", () => {
  const read = readDocumentText([
    "Surname",
    "Hassan",
    "Given names",
    "Amina",
    "Date of birth",
    "20 JAN 1992",
  ].join("\n"));
  assert.equal(value(read, "surname"), "Hassan");
  assert.equal(value(read, "given_names"), "Amina");
  assert.equal(value(read, "date_of_birth"), "1992-01-20");
});

test("a date that could be either day or month order is left blank", () => {
  const read = readDocumentText([
    "First name: Samir",
    "Last name: Hassan",
    "Date of birth: 04/05/1990",
  ].join("\n"));
  assert.equal(value(read, "given_names"), "Samir");
  assert.equal(value(read, "surname"), "Hassan");
  assert.equal(value(read, "date_of_birth"), "");
});

test("text without a name or date does not fill the form", () => {
  const read = readDocumentText("REPUBLIC OF KENYA\nIDENTITY CARD");
  assert.equal(read.status, "failed");
  assert.deepEqual(read.fields, []);
});

function value(read: ReturnType<typeof readDocumentText>, key: string): string {
  return read.fields.find((field) => field.fieldKey === key)?.value ?? "";
}
