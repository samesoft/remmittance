import assert from "node:assert/strict";
import test from "node:test";
import {
  capacityText,
  dashboardLoadError,
  displayAmount,
  filterDashboardRows,
  limitingReasonLabel,
  mainAgentNotices,
  metricUnavailable,
  sortDashboardRows,
  visibleReport,
  type Capacity,
  type DashboardRow,
} from "./dashboard-view";

function capacity(amount: string | null, reason: Capacity["limitingReason"], state: Capacity["state"] = "available"): Capacity {
  return { state, amountMinor: amount, limitingReason: reason, basis: "total_debit", complianceIncluded: false };
}

function row(name: string, amount: string | null, sent: string | null): DashboardRow {
  return {
    id: name,
    name,
    code: name.slice(0, 2).toLowerCase(),
    status: "ACTIVE",
    assignedCapMinor: "8000",
    available: capacity(amount, amount == null ? "not_configured" : "main_funding", amount == null ? "not_configured" : "available"),
    sentToday: sent == null ? null : { count: 1, principalMinor: sent },
    sentMonth: sent == null ? null : { count: 1, principalMinor: sent },
  };
}

test("a different membership hides the previous dashboard", () => {
  const loaded = { membershipId: "branch-a", body: { membershipId: "branch-a", amount: "3000" } };
  assert.equal(visibleReport("branch-b", loaded), null);
  assert.deepEqual(visibleReport("branch-a", loaded), loaded.body);
});

test("shared capacity stays the lesser amount and names the limit", () => {
  assert.equal(capacityText(capacity("500", "operator_headroom"), "USD", 2), "USD 5.00");
  assert.equal(limitingReasonLabel("operator_headroom"), "Limited by this operator cap");
  assert.equal(limitingReasonLabel("main_funding").toLowerCase().includes("cash"), false);
  assert.equal(dashboardLoadError, "Unable to load");
});

test("null amounts stay unavailable and a real zero stays zero", () => {
  assert.equal(displayAmount(null, "USD", 2), metricUnavailable);
  assert.equal(displayAmount("0", "USD", 2), "USD 0.00");
  assert.equal(displayAmount("500", "USD", 2), "USD 5.00");
});

test("one notice names a shared missing calendar, and a platform admin gets the existing setting", () => {
  const hidden = mainAgentNotices({
    timezoneConfigured: false,
    canPublishSendingRules: false,
    fundingState: "available",
    missingBranchCap: false,
  });
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0]?.href, undefined);
  assert.equal(hidden[0]?.message.includes("platform administrator"), true);
  const linked = mainAgentNotices({
    timezoneConfigured: false,
    canPublishSendingRules: true,
    fundingState: "zero",
    missingBranchCap: true,
  });
  assert.deepEqual(linked.map((notice) => notice.id), ["dash-notice-timezone", "dash-notice-caps"]);
  assert.equal(linked[0]?.href, "/platform/settings/sending-rules");
  assert.equal(linked[1]?.href, "/agent/sub-agents");
});

test("an inactive agent and a missing cap do not share one invented cause", () => {
  const inactive = mainAgentNotices({
    timezoneConfigured: true,
    canPublishSendingRules: false,
    fundingState: "inactive",
    missingBranchCap: true,
  });
  assert.equal(inactive.length, 1);
  assert.equal(inactive[0]?.href, undefined);
  assert.equal(inactive[0]?.message.includes("not active"), true);
  const caps = mainAgentNotices({
    timezoneConfigured: true,
    canPublishSendingRules: false,
    fundingState: "available",
    missingBranchCap: true,
  });
  assert.equal(caps[0]?.href, "/agent/sub-agents");
  const ready = mainAgentNotices({
    timezoneConfigured: true,
    canPublishSendingRules: false,
    fundingState: "zero",
    missingBranchCap: false,
  });
  assert.deepEqual(ready, []);
});

test("search and sort use branch name, available capacity, and sent today", () => {
  const rows = [row("Quiet", "3000", "0"), row("Alpha", "500", "4000"), row("Closed", null, null)];
  assert.deepEqual(filterDashboardRows(rows, "alp").map((item) => item.name), ["Alpha"]);
  assert.deepEqual(sortDashboardRows(rows, "available").map((item) => item.name), ["Quiet", "Alpha", "Closed"]);
  assert.deepEqual(sortDashboardRows(rows, "sentToday").map((item) => item.name), ["Alpha", "Quiet", "Closed"]);
  assert.deepEqual(sortDashboardRows(rows, "name").map((item) => item.name), ["Alpha", "Closed", "Quiet"]);
});
