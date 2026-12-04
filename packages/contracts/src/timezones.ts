import { countryTimezones } from "./country-timezones";

/** IANA timezones for one country. An unknown country returns none. */
export function timezonesForCountry(countryCode: string): string[] {
  const country = countryCode.trim().toUpperCase();
  const listed = countryTimezones[country];
  if (!listed) {
    return [];
  }
  const known = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []);
  return listed.filter((zone) => known.size === 0 || known.has(zone));
}
