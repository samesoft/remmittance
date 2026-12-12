import assert from "node:assert/strict";
import test from "node:test";
import {
  commissionPercentBps,
  commissionWithinCeiling,
  formatCommissionPercent,
  subAgentCommissionCeilingSchema,
} from "./sub-agent-commission";

test("a country maximum accepts a percent up to 100 and refuses a higher one", () => {
  assert.equal(commissionPercentBps("25"), 2500);
  assert.equal(commissionPercentBps("25.5"), 2550);
  assert.equal(commissionPercentBps("0"), 0);
  assert.equal(commissionPercentBps("100"), 10000);
  assert.equal(commissionPercentBps("100.01"), null);
  assert.equal(commissionPercentBps("101"), null);
  assert.equal(formatCommissionPercent(2500), "25");
  assert.equal(formatCommissionPercent(2550), "25.5");
  assert.equal(formatCommissionPercent(2501), "25.01");
  assert.equal(commissionWithinCeiling(2500, 2500), true);
  assert.equal(commissionWithinCeiling(2501, 2500), false);
  assert.equal(commissionWithinCeiling(0, 0), true);
  assert.equal(
    subAgentCommissionCeilingSchema.safeParse({ countryCode: "ke", percent: "25" }).success,
    true,
  );
  assert.equal(
    subAgentCommissionCeilingSchema.safeParse({ countryCode: "KEN", percent: "25" }).success,
    false,
  );
});
