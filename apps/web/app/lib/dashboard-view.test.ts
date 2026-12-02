import assert from "node:assert/strict";
import test from "node:test";
import {
  capacityText,
  dashboardLoadError,
  filterDashboardRows,
  limitingReasonLabel,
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

test("search and sort use branch name, available capacity, and sent today", () => {
  const rows = [row("Quiet", "3000", "0"), row("Alpha", "500", "4000"), row("Closed", null, null)];
  assert.deepEqual(filterDashboardRows(rows, "alp").map((item) => item.name), ["Alpha"]);
  assert.deepEqual(sortDashboardRows(rows, "available").map((item) => item.name), ["Quiet", "Alpha", "Closed"]);
  assert.deepEqual(sortDashboardRows(rows, "sentToday").map((item) => item.name), ["Alpha", "Quiet", "Closed"]);
  assert.deepEqual(sortDashboardRows(rows, "name").map((item) => item.name), ["Alpha", "Closed", "Quiet"]);
});
