/**
 * Region codes that Intl still names, but that are not a country a form can store.
 * Several of these reuse the English name of a current country.
 */
const retiredRegionCodes = new Set([
  "AN",
  "BU",
  "CS",
  "DD",
  "DY",
  "EU",
  "EZ",
  "FX",
  "HV",
  "NH",
  "QO",
  "RH",
  "SU",
  "TP",
  "UK",
  "UN",
  "VD",
  "XA",
  "XB",
  "YD",
  "YU",
  "ZR",
  "ZZ",
]);

export function isSelectableCountryCode(code: string): boolean {
  return /^[A-Z]{2}$/.test(code) && !retiredRegionCodes.has(code);
}
