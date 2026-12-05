import assert from "node:assert/strict";
import test from "node:test";
import { complianceCaseCsv, complianceElapsedLabel } from "./compliance-case-report";
import type { ComplianceReportRow } from "./compliance";

function row(overrides: Partial<ComplianceReportRow> = {}): ComplianceReportRow {
  return {
    caseId: "case-1",
    remittanceId: "transfer-1",
    mainAgentId: "tenant-1",
    transferReference: "T-100",
    fromLabel: "Market Desk (US)",
    toLabel: "KE",
    senderName: "Ada Sender",
    receiverName: "Bo Receiver",
    originCountry: "US",
    originRegion: null,
    destinationCountry: "KE",
    destinationRegion: null,
    corridorCode: "US-KE",
    sendingBranchId: "branch-1",
    sendingBranchName: "Market Desk",
    sendingBranchCountry: "US",
    sendingLocality: null,
    amountMinor: 2000,
    currencyCode: "USD",
    purposeCode: "FAMILY_SUPPORT",
    purposeLabel: "Family support",
    triggers: ["MONTHLY_THRESHOLD_EXCEEDED"],
    triggerLabel: "MONTHLY_THRESHOLD_EXCEEDED",
    transferRevision: 1,
    regionalRuleId: "rule-1",
    regionalVersion: 1,
    singleRuleId: "rule-1",
    singleVersion: 1,
    monthlyRuleId: "rule-1",
    monthlyVersion: 1,
    individualLimitId: null,
    individualVersion: null,
    thresholdSource: "REGIONAL",
    status: "APPROVED",
    submittedByMembershipId: "sender-membership",
    submittedByName: "Sending Operator",
    assignedToMembershipId: "officer-b",
    assignedToName: "Officer B",
    officerMembershipId: "officer-b",
    officerName: "Officer B",
    resolvedByMembershipId: "officer-b",
    resolvedByName: "Officer B",
    decisionAction: "APPROVE",
    decisionReason: "Cleared after handoff",
    submittedAt: "2026-12-05T08:00:00.000Z",
    queuedAt: "2026-12-05T08:00:00.000Z",
    receivedAt: "2026-12-05T08:00:00.000Z",
    firstReviewAt: "2026-12-05T08:10:00.000Z",
    resolvedAt: "2026-12-05T08:40:00.000Z",
    sendingTimezone: "America/Chicago",
    complianceTimezone: "Africa/Nairobi",
    queueWaitMinutes: 10,
    awaitingInformationMinutes: 0,
    elapsedMinutes: 40,
    elapsedKind: "resolved",
    receivedDateField: "queued_at",
    ...overrides,
  };
}

test("a missing duration stays blank in the export and unknown on screen", () => {
  assert.equal(complianceElapsedLabel(null, "unknown"), "Unknown");
  assert.equal(complianceElapsedLabel(null, "open"), "Unknown");
  const csv = complianceCaseCsv([row({ firstReviewAt: null, queueWaitMinutes: null, elapsedMinutes: null, elapsedKind: "unknown" })]);
  assert.match(csv, /queued_at/);
  assert.match(csv, /2026-12-05T08:00:00.000Z \(America\/Chicago\)/);
  assert.match(csv, /2026-12-05T08:00:00.000Z \(Africa\/Nairobi\)/);
  assert.match(csv, /America\/Chicago/);
  assert.match(csv, /Africa\/Nairobi/);
  assert.equal(csv.includes("PRIVATE-NOTE"), false);
  assert.equal(csv.includes("documentNumber"), false);
  const wait = csv.split("\r\n")[1]?.split(",") ?? [];
  const headers = csv.split("\r\n")[0]?.split(",") ?? [];
  assert.equal(wait[headers.indexOf("queue_wait_minutes")], "");
  assert.equal(wait[headers.indexOf("elapsed_minutes")], "");
  assert.equal(wait[headers.indexOf("received_date_basis")], "queued_at");
  assert.equal(wait[0], "queued_at");
});

test("elapsed minutes stay numeric and both triggers stay on one row", () => {
  const csv = complianceCaseCsv([
    row({
      triggers: ["SINGLE_TRANSFER_THRESHOLD_EXCEEDED", "MONTHLY_THRESHOLD_EXCEEDED"],
      triggerLabel: "SINGLE_TRANSFER_THRESHOLD_EXCEEDED, MONTHLY_THRESHOLD_EXCEEDED",
    }),
  ]);
  assert.equal(csv.split("\r\n").length, 2);
  assert.match(csv, /"SINGLE_TRANSFER_THRESHOLD_EXCEEDED, MONTHLY_THRESHOLD_EXCEEDED"/);
  assert.match(csv, /,10,0,40\r?$/);
  assert.equal(complianceElapsedLabel(4.5, "open"), "Open 4.50 min");
  assert.equal(complianceElapsedLabel(40, "resolved"), "40 min");
});
