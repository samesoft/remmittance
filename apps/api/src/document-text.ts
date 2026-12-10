import { normalizeGivenName, verbatimGivenName } from "@remit/contracts";
import type { CaptureExtraction, CaptureField } from "@remit/db";

const months: Record<string, number> = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

const surnameLabel = /^(?:surname|last name|family name)\b[:/\s-]*(.*)$/i;
const givenLabel = /^(?:given names|given name|first name|forenames?)\b[:/\s-]*(.*)$/i;
const birthLabel = /^(?:date of birth|birth date|dob)\b[:/\s-]*(.*)$/i;
const labelLine = /^(?:surname|last name|family name|given names|given name|first name|forenames?|date of birth|birth date|dob)\b/i;
const namePattern = /^[\p{L}][\p{L} '-]*$/u;

/** Read a name and date of birth from Tesseract text. A match fills the form; anything unclear is left blank. */
export function readDocumentText(text: string): CaptureExtraction {
  const fields = readMachineZone(text) ?? readLabels(text);
  if (!fields.some((field) => field.confidence === "high" && field.value)) {
    return { status: "failed", fields: [] };
  }
  return { status: "extracted", fields };
}

function readMachineZone(text: string): CaptureField[] | null {
  const lines = text
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/[^A-Z0-9<]/g, ""))
    .filter((line) => line.length === 30 || line.length === 44);
  for (let index = 0; index < lines.length - 1; index += 1) {
    const first = lines[index] ?? "";
    const second = lines[index + 1] ?? "";
    if (first.length === 44 && second.length === 44 && first.startsWith("P<")) {
      const parsed = readPassport(first, second);
      if (parsed) {
        return parsed;
      }
    }
  }
  for (let index = 0; index < lines.length - 2; index += 1) {
    const first = lines[index] ?? "";
    const second = lines[index + 1] ?? "";
    const third = lines[index + 2] ?? "";
    if (first.length === 30 && second.length === 30 && third.length === 30 && /^[IAC]</.test(first)) {
      const parsed = readIdentityCard(second, third);
      if (parsed) {
        return parsed;
      }
    }
  }
  return null;
}

function readPassport(line1: string, line2: string): CaptureField[] | null {
  if (!checkMatches(line2.slice(13, 19), line2[19])) {
    return null;
  }
  const names = splitMachineName(line1.slice(5));
  const born = expandDate(line2.slice(13, 19), "birth");
  if (!names || !born) {
    return null;
  }
  const fields: CaptureField[] = [
    field("surname", names.surname),
    field("date_of_birth", born),
  ];
  const number = line2.slice(0, 9).replace(/<+$/g, "");
  if (checkMatches(line2.slice(0, 9), line2[9]) && /^[A-Z0-9]{5,9}$/.test(number)) {
    fields.push(field("document_number", number));
  }
  if (checkMatches(line2.slice(21, 27), line2[27])) {
    const expiry = expandDate(line2.slice(21, 27), "expiry");
    if (expiry) {
      fields.push(field("expiry", expiry));
    }
  }
  return fields;
}

function readIdentityCard(dates: string, nameLine: string): CaptureField[] | null {
  if (!checkMatches(dates.slice(0, 6), dates[6])) {
    return null;
  }
  const names = splitMachineName(nameLine);
  const born = expandDate(dates.slice(0, 6), "birth");
  if (!names || !born) {
    return null;
  }
  const fields: CaptureField[] = [
    field("surname", names.surname),
    field("given_names", names.given),
    field("date_of_birth", born),
  ];
  if (checkMatches(dates.slice(8, 14), dates[14])) {
    const expiry = expandDate(dates.slice(8, 14), "expiry");
    if (expiry) {
      fields.push(field("expiry", expiry));
    }
  }
  return fields;
}

function readLabels(text: string): CaptureField[] {
  const rows = text.split(/\r?\n/).map((row) => row.trim()).filter((row) => row.length > 0);
  const fields: CaptureField[] = [];
  const surname = labeledValue(rows, surnameLabel);
  const given = labeledValue(rows, givenLabel);
  const born = labeledValue(rows, birthLabel);
  const surnameName = surname ? cleanName(surname) : null;
  const givenName = given ? verbatimGivenName(given) : null;
  if (surnameName) {
    fields.push(field("surname", surnameName));
  }
  if (givenName) {
    fields.push(field("given_names", givenName));
  }
  if (born) {
    const parsed = parseDate(born);
    if (parsed?.confidence === "high") {
      fields.push(field("date_of_birth", parsed.value));
    }
  }
  return fields;
}

export type PassportMachineName = {
  zoneFound: boolean;
  givenNames: string | null;
  surname: string | null;
  incomplete: boolean;
  ambiguousSplit: boolean;
};

export type AlignedPassportNames = {
  given: string | null;
  surname: string | null;
  swapped: boolean;
  /** The machine spelling replaced a printed line that had added or missing letters. */
  substituted: boolean;
};

/** Printed "Given names" text. This is not the machine-readable line. */
export function labeledGivenName(text: string): string | null {
  const rows = text.split(/\r?\n/).map((row) => row.trim()).filter((row) => row.length > 0);
  return verbatimGivenName(labeledValue(rows, givenLabel));
}

/** Checksummed passport MRZ names. The result is for comparison, not for the saved spelling. */
export function inspectPassportMrz(text: string): PassportMachineName {
  const lines = text
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/[^A-Z0-9<]/g, ""))
    .filter((line) => line.length === 44);
  const index = lines.findIndex((line, position) => line.startsWith("P<") && lines[position + 1]?.length === 44);
  if (index < 0) {
    return { zoneFound: false, givenNames: null, surname: null, incomplete: false, ambiguousSplit: false };
  }
  const line1 = lines[index] ?? "";
  const line2 = lines[index + 1] ?? "";
  const nameField = line1.slice(5);
  const split = splitPassportName(nameField);
  const birthOk = checkMatches(line2.slice(13, 19), line2[19]);
  return {
    zoneFound: true,
    givenNames: split.given,
    surname: machineSurname(nameField),
    incomplete: !birthOk || split.truncated || !split.given,
    ambiguousSplit: split.ambiguous,
  };
}

/**
 * A passport prints the surname above the given names. A reader that swaps those
 * lines is put back when a complete machine line says so. A printed spelling that
 * matches the machine line is kept. Added or missing letters use the machine spelling.
 */
export function alignPassportNames(input: {
  printedGiven: string | null;
  printedSurname: string | null;
  machineGiven: string | null;
  machineSurname: string | null;
}): AlignedPassportNames {
  const printedGiven = verbatimGivenName(input.printedGiven);
  const printedSurname = verbatimGivenName(input.printedSurname);
  const machineGiven = cleanName(input.machineGiven ?? "");
  const machineSurname = cleanName(input.machineSurname ?? "");
  if (!printedGiven || !printedSurname || !machineGiven || !machineSurname) {
    return { given: printedGiven, surname: printedSurname, swapped: false, substituted: false };
  }
  const swapped = nearerName(printedGiven, machineSurname, machineGiven) && nearerName(printedSurname, machineGiven, machineSurname);
  if (!swapped) {
    return { given: printedGiven, surname: printedSurname, swapped: false, substituted: false };
  }
  const givenFromPrint = sameName(printedSurname, machineGiven);
  const surnameFromPrint = sameName(printedGiven, machineSurname);
  return {
    given: givenFromPrint ? printedSurname : machineGiven,
    surname: surnameFromPrint ? printedGiven : machineSurname,
    swapped: true,
    substituted: !givenFromPrint || !surnameFromPrint,
  };
}

function machineSurname(nameField: string): string | null {
  const separator = nameField.indexOf("<<");
  if (separator <= 0) {
    return null;
  }
  return cleanName(nameField.slice(0, separator).replace(/</g, " "));
}

function sameName(printed: string, machine: string): boolean {
  return foldName(printed) === foldName(machine);
}

function nearerName(printed: string, target: string, other: string): boolean {
  const value = foldName(printed);
  return editDistance(value, foldName(target)) < editDistance(value, foldName(other));
}

function foldName(value: string): string {
  return normalizeGivenName(value).replace(/ /g, "");
}

function editDistance(left: string, right: string): number {
  if (Math.abs(left.length - right.length) > 4) {
    return 5;
  }
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const current = row[j] ?? 0;
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      row[j] = Math.min(current + 1, (row[j - 1] ?? 0) + 1, previous + cost);
      previous = current;
    }
  }
  return row[right.length] ?? 5;
}

function splitPassportName(nameField: string): { given: string | null; ambiguous: boolean; truncated: boolean } {
  const truncated = nameField.length > 0 && !nameField.endsWith("<");
  const separator = nameField.indexOf("<<");
  if (separator < 0) {
    return { given: null, ambiguous: true, truncated };
  }
  const givenBody = nameField.slice(separator + 2).replace(/<+$/g, "");
  if (givenBody.includes("<<")) {
    return { given: null, ambiguous: true, truncated };
  }
  const tokens = givenBody.split("<");
  if (tokens.some((token) => token.length === 0)) {
    return { given: null, ambiguous: true, truncated };
  }
  const given = tokens.join(" ").trim();
  return { given: given || null, ambiguous: false, truncated };
}

function labeledValue(rows: string[], pattern: RegExp): string | null {
  for (let index = 0; index < rows.length; index += 1) {
    const match = rows[index]?.match(pattern);
    if (!match) {
      continue;
    }
    const inline = match[1]?.trim() ?? "";
    if (inline && !labelLine.test(inline)) {
      return inline;
    }
    const next = rows[index + 1]?.trim() ?? "";
    if (next && !labelLine.test(next)) {
      return next;
    }
  }
  return null;
}

function splitMachineName(raw: string): { surname: string; given: string } | null {
  const [surnameRaw, givenRaw = ""] = raw.split("<<", 2);
  const surname = cleanName((surnameRaw ?? "").replace(/</g, " "));
  const given = cleanName(givenRaw.replace(/</g, " "));
  if (!surname || !given) {
    return null;
  }
  return { surname, given };
}

function cleanName(raw: string): string | null {
  const value = raw.replace(/\s+/g, " ").trim();
  if (!value || value.length > 80 || !namePattern.test(value)) {
    return null;
  }
  return value;
}

function parseDate(raw: string): { value: string; confidence: "high" } | null {
  const text = raw.trim().toUpperCase();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const value = calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return value ? { value, confidence: "high" } : null;
  }
  const named = text.match(/^(\d{1,2})[ ./ -]([A-Z]{3,9})[ ./ -](\d{4})$/);
  if (named) {
    const month = months[named[2] ?? ""];
    const value = month ? calendarDate(Number(named[3]), month, Number(named[1])) : null;
    return value ? { value, confidence: "high" } : null;
  }
  const numeric = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!numeric) {
    return null;
  }
  const first = Number(numeric[1]);
  const second = Number(numeric[2]);
  const year = Number(numeric[3]);
  if (first > 12 && second <= 12) {
    const value = calendarDate(year, second, first);
    return value ? { value, confidence: "high" } : null;
  }
  if (second > 12 && first <= 12) {
    const value = calendarDate(year, first, second);
    return value ? { value, confidence: "high" } : null;
  }
  return null;
}

function expandDate(raw: string, kind: "birth" | "expiry"): string | null {
  if (!/^\d{6}$/.test(raw)) {
    return null;
  }
  const yearPart = Number(raw.slice(0, 2));
  const month = Number(raw.slice(2, 4));
  const day = Number(raw.slice(4, 6));
  const now = new Date().getUTCFullYear();
  let year = 2000 + yearPart;
  if (kind === "birth" && year > now) {
    year -= 100;
  }
  if (kind === "expiry" && year < now - 20) {
    year += 100;
  }
  if (kind === "birth" && (year > now || year < 1900)) {
    return null;
  }
  return calendarDate(year, month, day);
}

function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  const monthText = String(month).padStart(2, "0");
  const dayText = String(day).padStart(2, "0");
  return `${year}-${monthText}-${dayText}`;
}

function checkMatches(data: string, digit: string | undefined): boolean {
  if (!digit || !/^\d$/.test(digit)) {
    return false;
  }
  return checkDigit(data) === Number(digit);
}

function checkDigit(data: string): number {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let index = 0; index < data.length; index += 1) {
    const char = data[index] ?? "<";
    const value = char === "<" ? 0 : char >= "0" && char <= "9" ? char.charCodeAt(0) - 48 : char.charCodeAt(0) - 55;
    sum += value * (weights[index % 3] ?? 0);
  }
  return sum % 10;
}

function field(fieldKey: CaptureField["fieldKey"], value: string): CaptureField {
  return { fieldKey, value, confidence: "high" };
}
