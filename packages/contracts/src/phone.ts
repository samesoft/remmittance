import {
  getCountryCallingCode,
  getCountries,
  getExampleNumber,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";

const countries = new Set<string>(getCountries());

/** National lengths the desk requires when the library example is an older shorter form. */
const nationalDigitLength: Partial<Record<CountryCode, number>> = {
  SO: 9,
};

export type CallingCountry = {
  code: string;
  name: string;
  callingCode: string;
};

export type NormalizedBusinessPhone =
  | { ok: true; e164: string | null }
  | { ok: false; reason: "invalid" | "country" };

function asCountry(value: string | undefined): CountryCode | undefined {
  const code = value?.trim().toUpperCase() ?? "";
  return countries.has(code) ? (code as CountryCode) : undefined;
}

function internationalForm(value: string): string | null {
  if (value.startsWith("+")) {
    return value;
  }
  if (value.startsWith("00")) {
    return `+${value.slice(2).trimStart()}`;
  }
  return null;
}

export function normalizeBusinessPhone(input: string, country?: string): NormalizedBusinessPhone {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: true, e164: null };
  }
  const international = internationalForm(trimmed);
  const callingCountry = asCountry(country);
  if (!international && !callingCountry) {
    return { ok: false, reason: "country" };
  }
  const parsed = international
    ? parsePhoneNumberFromString(international)
    : parsePhoneNumberFromString(trimmed, callingCountry);
  if (!parsed?.isValid()) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, e164: parsed.number };
}

export function phoneExample(country: string): string | null {
  const callingCountry = asCountry(country);
  if (!callingCountry) {
    return null;
  }
  return getExampleNumber(callingCountry, examples)?.formatNational() ?? null;
}

export type MobileEntry = {
  callingCode: string;
  digitCount: number;
  groups: number[];
};

/** The calling code and national digit groups for a country's mobile numbers. */
export function mobileEntry(country: string): MobileEntry | null {
  const callingCountry = asCountry(country);
  if (!callingCountry) {
    return null;
  }
  let callingCode = "";
  try {
    callingCode = getCountryCallingCode(callingCountry);
  } catch {
    return null;
  }
  const example = getExampleNumber(callingCountry, examples);
  const national = example?.nationalNumber ?? "";
  if (!example || national.length === 0) {
    return null;
  }
  const digitCount = nationalDigitLength[callingCountry] ?? national.length;
  const sample = digitCount === national.length ? national : `${national}${"0".repeat(digitCount)}`.slice(0, digitCount);
  const formatted = digitCount === national.length
    ? example.formatNational()
    : parsePhoneNumberFromString(sample, callingCountry)?.formatNational() ?? sample;
  let display = formatted;
  if (display.startsWith("0")) {
    display = display.slice(1).trimStart();
  }
  const groups = display.split(/\D+/).filter((part) => part.length > 0).map((part) => part.length);
  if (groups.reduce((sum, size) => sum + size, 0) !== digitCount) {
    return { callingCode, digitCount, groups: [digitCount] };
  }
  return { callingCode, digitCount, groups };
}

export function maskNationalDigits(digits: string, groups: number[]): string {
  const clean = digits.replace(/\D/g, "");
  const parts: string[] = [];
  let index = 0;
  for (const size of groups) {
    if (index >= clean.length) {
      break;
    }
    parts.push(clean.slice(index, index + size));
    index += size;
  }
  if (index < clean.length) {
    parts.push(clean.slice(index));
  }
  return parts.join(" ");
}

export function digitPlaceholder(groups: number[]): string {
  return groups.map((size) => "_".repeat(size)).join(" ");
}

export function callingCountries(locale = "en"): CallingCountry[] {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const rows: CallingCountry[] = [];
  for (const code of getCountries()) {
    let callingCode = "";
    try {
      callingCode = getCountryCallingCode(code);
    } catch {
      continue;
    }
    rows.push({ code, name: names.of(code) ?? code, callingCode });
  }
  rows.sort((left, right) => left.name.localeCompare(right.name) || left.code.localeCompare(right.code));
  return rows;
}
