import assert from "node:assert/strict";
import test from "node:test";
import {
  feeMinor,
  formatMajor,
  formatPercent,
  majorToMinor,
  parsePercent,
  promotionPhase,
  quoteFee,
  zonedLocalToUtc,
  type GrantRule,
  type QuoteInput,
} from "./fees";

const five = parsePercent("5");
const four = parsePercent("4");
const two = parsePercent("2");

function money(major: string): bigint {
  const minor = majorToMinor(major, 2);
  if (minor === null) {
    throw new Error(major);
  }
  return minor;
}

function input(overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    fromCountry: "US",
    toCountry: "KE",
    currencyCode: "USD",
    principalMinor: money("100"),
    mainAgentId: "agent-a",
    at: new Date("2026-08-15T12:00:00.000Z"),
    selector: "preview",
    defaultFee: five ? { id: "default-5", rate: five } : null,
    corridorFee: null,
    promotions: [],
    chosenGrantId: null,
    chosenGrant: null,
    ...overrides,
  };
}

function grant(overrides: Partial<GrantRule> = {}): GrantRule {
  if (!four) {
    throw new Error("rate");
  }
  return {
    id: "grant-4",
    rate: four,
    mainAgentId: "agent-a",
    fromCountry: "US",
    toCountry: "KE",
    currencyCode: "USD",
    thresholdMinor: money("1000"),
    startsAt: new Date("2026-01-01T00:00:00.000Z"),
    endsAt: new Date("2027-01-01T00:00:00.000Z"),
    allowDelegation: false,
    published: true,
    ...overrides,
  };
}

test("USA to Kenya at the default 5 percent collects principal plus fee", () => {
  const quote = quoteFee(input());
  assert.equal(quote.status, "priced");
  if (quote.status !== "priced") {
    return;
  }
  assert.equal(quote.base.source, "default");
  assert.equal(formatMajor(BigInt(quote.feeMinor), 2), "5.00");
  assert.equal(formatMajor(BigInt(quote.totalMinor), 2), "105.00");
  assert.equal(quote.offer, null);
});

test("a Kenya to USA corridor replaces the default only in that direction", () => {
  if (!two) {
    throw new Error("rate");
  }
  const kenya = quoteFee(input({
    fromCountry: "KE",
    toCountry: "US",
    currencyCode: "KES",
    principalMinor: money("10000"),
    corridorFee: { id: "ke-us", rate: two },
  }));
  assert.equal(kenya.status, "priced");
  if (kenya.status !== "priced") {
    return;
  }
  assert.equal(kenya.base.source, "corridor");
  assert.equal(kenya.base.ruleId, "ke-us");
  assert.equal(formatMajor(BigInt(kenya.feeMinor), 2), "200.00");
  assert.equal(formatMajor(BigInt(kenya.totalMinor), 2), "10200.00");

  const reverse = quoteFee(input({ corridorFee: null }));
  assert.equal(reverse.status, "priced");
  if (reverse.status !== "priced") {
    return;
  }
  assert.equal(reverse.base.source, "default");
  assert.equal(formatMajor(BigInt(reverse.feeMinor), 2), "5.00");
});

test("a 4 percent promotion lowers 5 percent and leaves a 2 percent corridor", () => {
  if (!four || !two) {
    throw new Error("rate");
  }
  const promotion = {
    id: "promo-4",
    title: "Charge 4%",
    rate: four,
    allCorridors: true,
    corridors: [],
    startsAt: new Date("2026-07-01T00:00:00.000Z"),
    endsAt: new Date("2026-10-01T00:00:00.000Z"),
  };
  const lowered = quoteFee(input({ promotions: [promotion] }));
  assert.equal(lowered.status, "priced");
  if (lowered.status !== "priced") {
    return;
  }
  assert.equal(lowered.promotion?.ruleId, "promo-4");
  assert.equal(lowered.chargedPercent, "4");
  assert.equal(formatMajor(BigInt(lowered.feeMinor), 2), "4.00");

  const corridor = quoteFee(input({
    fromCountry: "KE",
    toCountry: "US",
    currencyCode: "KES",
    principalMinor: money("10000"),
    corridorFee: { id: "ke-us", rate: two },
    promotions: [promotion],
  }));
  assert.equal(corridor.status, "priced");
  if (corridor.status !== "priced") {
    return;
  }
  assert.equal(corridor.promotion, null);
  assert.equal(corridor.chargedPercent, "2");
  assert.match(corridor.explanation.join(" "), /not lower/);
});

test("the lowest qualifying promotion is the one recorded", () => {
  const three = parsePercent("3");
  if (!four || !three) {
    throw new Error("rate");
  }
  const quote = quoteFee(input({
    promotions: [
      {
        id: "promo-b",
        title: "Charge 4%",
        rate: four,
        allCorridors: true,
        corridors: [],
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2027-01-01T00:00:00.000Z"),
      },
      {
        id: "promo-a",
        title: "Charge 3%",
        rate: three,
        allCorridors: true,
        corridors: [],
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2027-01-01T00:00:00.000Z"),
      },
    ],
  }));
  assert.equal(quote.status, "priced");
  if (quote.status !== "priced") {
    return;
  }
  assert.equal(quote.promotion?.ruleId, "promo-a");
  assert.equal(quote.chargedPercent, "3");
});

test("a greater-than USD 1000 grant qualifies at 1000.01 and can be chosen at 1200", () => {
  const chosen = grant();
  const exact = quoteFee(input({
    principalMinor: money("1000"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(exact.status, "rejected");
  if (exact.status === "rejected") {
    assert.equal(exact.reason, "below_threshold");
  }

  const penny = quoteFee(input({
    principalMinor: money("1000.01"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(penny.status, "priced");

  const chosenAt1200 = quoteFee(input({
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(chosenAt1200.status, "priced");
  if (chosenAt1200.status !== "priced") {
    return;
  }
  assert.equal(chosenAt1200.offer?.applied, true);
  assert.equal(formatMajor(BigInt(chosenAt1200.feeMinor), 2), "48.00");

  const unchosen = quoteFee(input({ principalMinor: money("1200") }));
  assert.equal(unchosen.status, "priced");
  if (unchosen.status !== "priced") {
    return;
  }
  assert.equal(formatMajor(BigInt(unchosen.feeMinor), 2), "60.00");
});

test("a promotion ends at the exclusive zoned instant and then the underlying rate returns", () => {
  const start = zonedLocalToUtc("2026-07-01T00:00", "Africa/Nairobi");
  const end = zonedLocalToUtc("2026-10-01T00:00", "Africa/Nairobi");
  assert.ok(start);
  assert.ok(end);
  assert.equal(start?.toISOString(), "2026-06-30T21:00:00.000Z");
  assert.equal(end?.toISOString(), "2026-09-30T21:00:00.000Z");
  if (!four || !start || !end) {
    return;
  }
  const promotion = {
    id: "july",
    title: "Charge 4%",
    rate: four,
    allCorridors: false,
    corridors: [{ fromCountry: "US", toCountry: "KE" }],
    startsAt: start,
    endsAt: end,
  };
  assert.equal(promotionPhase(start, start, end, true), "Active");
  assert.equal(promotionPhase(new Date(end.getTime() - 1), start, end, true), "Active");
  assert.equal(promotionPhase(end, start, end, true), "Ended");
  assert.equal(promotionPhase(new Date(start.getTime() - 1), start, end, true), "Scheduled");

  const during = quoteFee(input({ at: start, promotions: [promotion] }));
  const after = quoteFee(input({ at: end, promotions: [promotion] }));
  assert.equal(during.status, "priced");
  assert.equal(after.status, "priced");
  if (during.status === "priced" && after.status === "priced") {
    assert.equal(during.chargedPercent, "4");
    assert.equal(after.chargedPercent, "5");
    assert.equal(after.promotion, null);
  }
});

test("unauthorized, wrong-currency, and non-delegated use are rejected", () => {
  const chosen = grant();
  const otherAgent = quoteFee(input({
    mainAgentId: "agent-b",
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(otherAgent.status, "rejected");
  if (otherAgent.status === "rejected") {
    assert.equal(otherAgent.reason, "unauthorized_agent");
  }

  const wrongCurrency = quoteFee(input({
    currencyCode: "KES",
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(wrongCurrency.status, "rejected");
  if (wrongCurrency.status === "rejected") {
    assert.equal(wrongCurrency.reason, "wrong_currency");
  }

  const operator = quoteFee(input({
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "operator",
  }));
  assert.equal(operator.status, "rejected");
  if (operator.status === "rejected") {
    assert.equal(operator.reason, "delegation_required");
  }

  const delegated = quoteFee(input({
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: grant({ allowDelegation: true }),
    selector: "operator",
  }));
  assert.equal(delegated.status, "priced");

  const expired = quoteFee(input({
    at: new Date("2027-01-01T00:00:00.000Z"),
    principalMinor: money("1200"),
    chosenGrantId: chosen.id,
    chosenGrant: chosen,
    selector: "main-agent",
  }));
  assert.equal(expired.status, "rejected");
  if (expired.status === "rejected") {
    assert.equal(expired.reason, "outside_period");
  }
});

test("a chosen agent rate cannot raise a lower automatic rate", () => {
  if (!two) {
    throw new Error("rate");
  }
  const quote = quoteFee(input({
    corridorFee: { id: "us-ke-2", rate: two },
    principalMinor: money("1200"),
    chosenGrantId: "grant-4",
    chosenGrant: grant(),
    selector: "main-agent",
  }));
  assert.equal(quote.status, "priced");
  if (quote.status !== "priced") {
    return;
  }
  assert.equal(quote.offer?.applied, false);
  assert.equal(quote.chargedPercent, "2");
  assert.equal(formatMajor(BigInt(quote.feeMinor), 2), "24.00");
});

test("a missing approved rate is not a free transfer", () => {
  const quote = quoteFee(input({ defaultFee: null }));
  assert.equal(quote.status, "unavailable");
  if (quote.status === "unavailable") {
    assert.equal(quote.reason, "no_approved_fee");
  }
});

test("half-up rounding is applied once", () => {
  const half = parsePercent("50");
  const third = parsePercent("33.3333");
  assert.ok(half);
  assert.equal(feeMinor(1n, half ?? { numerator: 1, denominator: 2 }), 1n);
  assert.equal(formatPercent(parsePercent("5") ?? { numerator: 1, denominator: 1 }), "5");
  assert.equal(formatPercent(parsePercent("2.5") ?? { numerator: 1, denominator: 1 }), "2.5");
  assert.equal(third === null, false);
});
