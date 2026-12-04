import assert from "node:assert/strict";
import test from "node:test";
import { currencyForCountry, usdRateLocked } from "./country-currency";
import { formatExchangeRate, parseExchangeRate, quoteFromRateTable } from "./exchange-rate";

test("an exchange rate keeps six decimal places and rejects zero", () => {
  assert.equal(parseExchangeRate("1"), 1_000_000n);
  assert.equal(parseExchangeRate("129.25"), 129_250_000n);
  assert.equal(parseExchangeRate("129.253412"), 129_253_412n);
  assert.equal(parseExchangeRate("0"), null);
  assert.equal(parseExchangeRate("1.1234567"), null);
  assert.equal(parseExchangeRate("-1"), null);
  assert.equal(formatExchangeRate(1_000_000n), "1.00");
  assert.equal(formatExchangeRate(129_250_000n), "129.25");
});

test("a United States main agent is locked at one USD", () => {
  assert.equal(currencyForCountry("US"), "USD");
  assert.equal(usdRateLocked("USD"), true);
  assert.equal(currencyForCountry("KE"), "KES");
  assert.equal(usdRateLocked("KES"), false);
  assert.equal(currencyForCountry(null), null);
});

test("a market quote is read from the rate table and is not invented", () => {
  const text = '{"result":"success","rates":{"USD":1,"KES":129.2534127}}';
  assert.equal(quoteFromRateTable(text, "KES"), "129.253413");
  assert.equal(quoteFromRateTable(text, "SOS"), null);
  assert.equal(quoteFromRateTable('{"result":"error"}', "KES"), null);
});
