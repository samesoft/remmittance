import {
  getCountryCallingCode,
  getCountries,
  getExampleNumber,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";

const countries = new Set<string>(getCountries());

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
