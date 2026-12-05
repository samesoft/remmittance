import type { ComplianceReportRow } from "./compliance";

const columns: Array<[string, keyof ComplianceReportRow]> = [
  ["case_id", "caseId"],
  ["transfer_id", "remittanceId"],
  ["tenant_id", "mainAgentId"],
  ["transfer_reference", "transferReference"],
  ["sender_name", "senderName"],
  ["receiver_name", "receiverName"],
  ["origin_country", "originCountry"],
  ["destination_country", "destinationCountry"],
  ["corridor", "corridorCode"],
  ["sending_branch", "sendingBranchName"],
  ["principal_minor", "amountMinor"],
  ["currency", "currencyCode"],
  ["purpose_code", "purposeCode"],
  ["purpose_label", "purposeLabel"],
  ["trigger", "triggerLabel"],
  ["transfer_revision", "transferRevision"],
  ["regional_rule_id", "regionalRuleId"],
  ["regional_version", "regionalVersion"],
  ["single_rule_id", "singleRuleId"],
  ["single_version", "singleVersion"],
  ["monthly_rule_id", "monthlyRuleId"],
  ["monthly_version", "monthlyVersion"],
  ["status", "status"],
  ["submitted_by", "submittedByName"],
  ["officer", "officerName"],
  ["resolved_by", "resolvedByName"],
  ["decision", "decisionAction"],
  ["decision_reason", "decisionReason"],
  ["submitted_at", "submittedAt"],
  ["queued_at", "queuedAt"],
  ["first_review_at", "firstReviewAt"],
  ["resolved_at", "resolvedAt"],
  ["sending_timezone", "sendingTimezone"],
  ["compliance_timezone", "complianceTimezone"],
  ["queue_wait_minutes", "queueWaitMinutes"],
  ["awaiting_information_minutes", "awaitingInformationMinutes"],
  ["elapsed_minutes", "elapsedMinutes"],
];

export function complianceElapsedLabel(
  minutes: number | null,
  kind: ComplianceReportRow["elapsedKind"],
): string {
  if (kind === "unknown" || minutes === null) {
    return "Unknown";
  }
  const shown = Math.abs(minutes) < 10 ? minutes.toFixed(2) : String(Math.round(minutes));
  if (kind === "open") {
    return `Open ${shown} min`;
  }
  return `${shown} min`;
}

const timestampZone: Partial<Record<keyof ComplianceReportRow, "sendingTimezone" | "complianceTimezone">> = {
  submittedAt: "sendingTimezone",
  queuedAt: "complianceTimezone",
  firstReviewAt: "complianceTimezone",
  resolvedAt: "complianceTimezone",
};

export function complianceCaseCsv(rows: ComplianceReportRow[]): string {
  const header = ["received_date_basis", ...columns.map(([name]) => name)];
  const body = rows.map((row) =>
    ["queued_at", ...columns.map(([, key]) => csvCell(labelled(row, key)))].join(","),
  );
  return [header.join(","), ...body].join("\r\n");
}

function labelled(
  row: ComplianceReportRow,
  key: keyof ComplianceReportRow,
): ComplianceReportRow[keyof ComplianceReportRow] {
  const zoneKey = timestampZone[key];
  if (!zoneKey) {
    return row[key];
  }
  const value = row[key];
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  const zone = row[zoneKey];
  return typeof zone === "string" && zone.length > 0 ? `${value} (${zone})` : value;
}

function csvCell(value: ComplianceReportRow[keyof ComplianceReportRow]): string {
  if (value === null || value === undefined) {
    return "";
  }
  const text = Array.isArray(value) ? value.join(", ") : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}
