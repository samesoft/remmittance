import assert from "node:assert/strict";
import test from "node:test";
import { alignPassportNames, inspectPassportMrz, labeledGivenName, readDocumentText } from "./document-text";

const passport = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
].join("\n");

test("a passport machine-readable zone fills the surname and dates, and keeps given names separate", () => {
  const read = readDocumentText(passport);
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "surname"), "ERIKSSON");
  assert.equal(value(read, "given_names"), "");
  assert.equal(value(read, "date_of_birth"), "1974-08-12");
  assert.equal(value(read, "document_number"), "L898902C3");
  assert.equal(value(read, "expiry"), "2012-04-15");
  const machine = inspectPassportMrz(passport);
  assert.equal(machine.zoneFound, true);
  assert.equal(machine.givenNames, "ANNA MARIA");
  assert.equal(machine.surname, "ERIKSSON");
  assert.equal(machine.incomplete, false);
  assert.equal(machine.ambiguousSplit, false);
});

test("printed given names stay verbatim beside a different machine line", () => {
  const text = [
    "Given names",
    "MARIAM",
    "Surname",
    "HASSAN",
    "P<UTOHASSAN<<MARIAN<<<<<<<<<<<<<<<<<<<<<<<<<",
    "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
  ].join("\n");
  assert.equal(labeledGivenName(text), "MARIAM");
  const machine = inspectPassportMrz(text);
  assert.equal(machine.givenNames, "MARIAN");
  assert.equal(machine.ambiguousSplit, false);
});

test("two given names in the machine line stay two words", () => {
  const machine = inspectPassportMrz([
    "P<UTOHASSAN<<MARY<ANN<<<<<<<<<<<<<<<<<<<<<<<",
    "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
  ].join("\n"));
  assert.equal(machine.givenNames, "MARY ANN");
  assert.equal(machine.ambiguousSplit, false);
});

test("a swapped passport name is put back on the labeled line", () => {
  const exact = alignPassportNames({
    printedGiven: "NALEDI",
    printedSurname: "Thabo",
    machineGiven: "THABO",
    machineSurname: "NALEDI",
  });
  assert.equal(exact.swapped, true);
  assert.equal(exact.substituted, false);
  assert.equal(exact.given, "Thabo");
  assert.equal(exact.surname, "NALEDI");
  const extra = alignPassportNames({
    printedGiven: "NALEDIY",
    printedSurname: "THABOX",
    machineGiven: "THABO",
    machineSurname: "NALEDI",
  });
  assert.equal(extra.swapped, true);
  assert.equal(extra.substituted, true);
  assert.equal(extra.given, "THABO");
  assert.equal(extra.surname, "NALEDI");
  const sameLine = alignPassportNames({
    printedGiven: "MARIAM",
    printedSurname: "HASSAN",
    machineGiven: "MARIAN",
    machineSurname: "HASSAN",
  });
  assert.equal(sameLine.swapped, false);
  assert.equal(sameLine.given, "MARIAM");
});

test("a cut-off machine name and a double separator are not a clean read", () => {
  const full = "P<UTOHASSAN<<MARIAMXXXXXXXXXXXXXXXXXXXXXXXXX";
  assert.equal(full.length, 44);
  const truncated = inspectPassportMrz(`${full}\nL898902C36UTO7408122F1204159ZE184226B<<<<<10`);
  assert.equal(truncated.incomplete, true);
  const ambiguous = inspectPassportMrz([
    "P<UTOHASSAN<<MARY<<ANN<<<<<<<<<<<<<<<<<<<<<<",
    "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
  ].join("\n"));
  assert.equal(ambiguous.ambiguousSplit, true);
});

test("labeled identity lines fill the name and date of birth", () => {
  const read = readDocumentText([
    "Surname",
    "Hassan",
    "Given names",
    "José",
    "Date of birth",
    "20 JAN 1992",
  ].join("\n"));
  assert.equal(value(read, "surname"), "Hassan");
  assert.equal(value(read, "given_names"), "José");
  assert.equal(value(read, "date_of_birth"), "1992-01-20");
});

test("MARY ANN and a hyphenated name are not cut down to one word", () => {
  const read = readDocumentText([
    "Given names: MARY ANN",
    "Surname: HASSAN",
    "Date of birth: 20 JAN 1992",
  ].join("\n"));
  assert.equal(value(read, "given_names"), "MARY ANN");
  assert.equal(labeledGivenName("Given names: Mary-Ann\nSurname: Hassan"), "Mary-Ann");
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
