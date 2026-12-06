import { isSelectableCountryCode } from "@remit/contracts";

const callingCodes: Record<string, string> = {
  AE: "971", AU: "61", BD: "880", BE: "32", BR: "55", CA: "1", CH: "41", CN: "86",
  DE: "49", EG: "20", ES: "34", ET: "251", FR: "33", GB: "44", GH: "233", IN: "91",
  IT: "39", JP: "81", KE: "254", MX: "52", NG: "234", NL: "31", PH: "63", PK: "92",
  SA: "966", SE: "46", SG: "65", SO: "252", TZ: "255", UG: "256", US: "1", ZA: "27",
};

function regionCodes(): string[] {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const codes: string[] = [];
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      const name = names.of(code);
      if (name && name !== code && isSelectableCountryCode(code)) {
        codes.push(code);
      }
    }
  }
  return codes.length > 0 ? codes : Object.keys(callingCodes);
}

export type CountryOption = { code: string; name: string };

const countryCache = new Map<string, CountryOption[]>();

export function countryOptions(locale = "en"): CountryOption[] {
  const cached = countryCache.get(locale);
  if (cached) {
    return cached;
  }
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const options = regionCodes()
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((left, right) => left.name.localeCompare(right.name));
  countryCache.set(locale, options);
  return options;
}

export function callingCodeOptions(locale = "en"): Array<CountryOption & { callingCode: string }> {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  return Object.entries(callingCodes)
    .map(([code, callingCode]) => ({ code, callingCode, name: names.of(code) ?? code }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** A catalog code, a catalog name, or a full country name that is not in the catalog. */
export function countryCodeFromEntry(entry: string, catalog: CountryOption[]): string | null {
  const text = entry.trim();
  if (!text) {
    return null;
  }
  const upper = text.toUpperCase();
  const listed = catalog.find(
    (country) => country.code.toUpperCase() === upper || country.name.toLowerCase() === text.toLowerCase(),
  );
  if (listed) {
    return listed.code.toUpperCase();
  }
  const known = countryOptions().find(
    (country) => country.code === upper || country.name.toLowerCase() === text.toLowerCase(),
  );
  return known?.code ?? null;
}

export function composeE164(callingCode: string, national: string): string | null {
  const digits = national.replace(/[^\d]/g, "").replace(/^0+/, "");
  const value = `+${callingCode}${digits}`;
  return /^\+[1-9][0-9]{1,14}$/.test(value) ? value : null;
}
