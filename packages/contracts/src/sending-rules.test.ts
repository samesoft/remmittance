import assert from "node:assert/strict";
import test from "node:test";
import { excessBandsCover, sendingRuleDraftSchema } from "./sending-rules";

const draft = {
  mainAgentId: "11111111-1111-4111-8111-111111111111",
  scopeCountry: "US",
  scopeRegion: null,
  singleMode: "NO_THRESHOLD",
  singleAmountMinor: null,
  monthlyMode: "SET_AMOUNT",
  monthlyAmountMinor: 100000,
  currencyCode: "USD",
  timezone: "Africa/Nairobi",
  effectiveOn: "2026-01-01",
};

test("excess bands cover every positive amount without a gap", () => {
  assert.equal(excessBandsCover([
    { fromExclusiveMinor: 0, toInclusiveMinor: 15000, action: "REQUIRE_APPROVAL" },
    { fromExclusiveMinor: 15000, toInclusiveMinor: null, action: "BLOCK_AT_COUNTER" },
  ]), true);
  assert.equal(excessBandsCover([
    { fromExclusiveMinor: 0, toInclusiveMinor: 15000, action: "REQUIRE_APPROVAL" },
    { fromExclusiveMinor: 15001, toInclusiveMinor: null, action: "BLOCK_AT_COUNTER" },
  ]), false);
});

test("a country rule can review a bounded excess and block above it", () => {
  const parsed = sendingRuleDraftSchema.safeParse({
    ...draft,
    exactLimitAction: "CONTINUE",
    excessPolicy: "BANDS",
    bands: [
      { fromExclusiveMinor: 0, toInclusiveMinor: 15000, action: "REQUIRE_APPROVAL" },
      { fromExclusiveMinor: 15000, toInclusiveMinor: null, action: "BLOCK_AT_COUNTER" },
    ],
  });
  assert.equal(parsed.success, true);
});

test("an older rule draft still means review any excess", () => {
  const parsed = sendingRuleDraftSchema.safeParse(draft);
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.exactLimitAction, "CONTINUE");
    assert.equal(parsed.data.excessPolicy, "REVIEW_ANY_EXCESS");
  }
});
