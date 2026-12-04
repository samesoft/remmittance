/** Primary currency for an operating country. A USD currency is locked at 1 USD per 1 USD. */
const currencyByCountry: Record<string, string> = {
  AE: "AED", AT: "EUR", AU: "AUD", BD: "BDT", BE: "EUR", BR: "BRL", CA: "CAD", CH: "CHF",
  CN: "CNY", CY: "EUR", DE: "EUR", DJ: "DJF", EE: "EUR", EG: "EGP", ES: "EUR", ET: "ETB",
  FI: "EUR", FR: "EUR", GB: "GBP", GH: "GHS", GR: "EUR", HR: "EUR", IE: "EUR", IN: "INR",
  IT: "EUR", JP: "JPY", KE: "KES", LT: "EUR", LU: "EUR", LV: "EUR", MT: "EUR", MX: "MXN",
  NG: "NGN", NL: "EUR", PH: "PHP", PK: "PKR", PT: "EUR", SA: "SAR", SE: "SEK", SG: "SGD",
  SI: "EUR", SK: "EUR", SO: "SOS", TZ: "TZS", UG: "UGX", US: "USD", ZA: "ZAR",
  EC: "USD", SV: "USD", PA: "USD", PR: "USD", GU: "USD", VI: "USD",
};

export function currencyForCountry(country: string | null | undefined): string | null {
  const code = country?.trim().toUpperCase() ?? "";
  return currencyByCountry[code] ?? null;
}

export function usdRateLocked(currencyCode: string | null): boolean {
  return currencyCode === "USD";
}
