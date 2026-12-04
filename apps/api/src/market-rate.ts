import { quoteFromRateTable } from "@remit/db";

const marketUrl = "https://open.er-api.com/v6/latest/USD";
const marketTimeoutMs = 4_000;
const marketCacheMs = 10 * 60 * 1000;

type CachedQuote = { at: string; rates: string; expires: number };

let cached: CachedQuote | null = null;
let pending: Promise<CachedQuote | null> | null = null;

export type MarketQuote = { rate: string | null; at: string | null };

/** Reference price of one USD in the local currency. A failed lookup returns no number. */
export async function marketRate(currency: string | null): Promise<MarketQuote> {
  if (!currency) {
    return { rate: null, at: null };
  }
  if (currency === "USD") {
    return { rate: "1.00", at: null };
  }
  const table = await loadTable();
  if (!table) {
    return { rate: null, at: null };
  }
  return { rate: quoteFromRateTable(table.rates, currency), at: table.at };
}

async function loadTable(): Promise<CachedQuote | null> {
  if (cached && cached.expires > Date.now()) {
    return cached;
  }
  if (!pending) {
    pending = fetchTable().finally(() => {
      pending = null;
    });
  }
  return pending;
}

async function fetchTable(): Promise<CachedQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), marketTimeoutMs);
  try {
    const response = await fetch(marketUrl, { signal: controller.signal });
    if (!response.ok) {
      return cached;
    }
    const rates = await response.text();
    if (!/"result"\s*:\s*"success"/.test(rates)) {
      return cached;
    }
    const at = rates.match(/"time_last_update_utc"\s*:\s*"([^"]+)"/)?.[1] ?? new Date().toISOString();
    cached = { at, rates, expires: Date.now() + marketCacheMs };
    return cached;
  } catch {
    return cached;
  } finally {
    clearTimeout(timer);
  }
}
