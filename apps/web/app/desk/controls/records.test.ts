import assert from "node:assert/strict";
import test from "node:test";
import { adjustmentAmountText, adjustmentDateText, reviewActions } from "./records";

test("adjustment records format the stored date and amount", () => {
  assert.equal(adjustmentDateText("2026-12-02T19:12:00.000Z"), "Dec 2, 2026, 7:12 PM UTC");
  assert.equal(adjustmentDateText(null), "—");
  assert.equal(adjustmentDateText("not-a-date"), "—");
  assert.equal(adjustmentAmountText(5000, "USD"), "$50.00");
  assert.equal(adjustmentAmountText(5000, null), "50.00");
  assert.equal(adjustmentAmountText(null, "USD"), "—");
});

test("the proposer can reject an adjustment and cannot approve it", () => {
  assert.deepEqual(reviewActions({ status: "PROPOSED", proposedBy: "maker" }, "maker"), {
    approve: false,
    reject: true,
  });
  assert.deepEqual(reviewActions({ status: "PROPOSED", proposedBy: "maker" }, "checker"), {
    approve: true,
    reject: true,
  });
  assert.deepEqual(reviewActions({ status: "POSTED", proposedBy: "maker" }, "checker"), {
    approve: false,
    reject: false,
  });
});
