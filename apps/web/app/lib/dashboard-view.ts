import { formatMinorUnits } from "./money";

export const dashboardLoadError = "Unable to load";
export const metricUnavailable = "—";

export type DashboardNotice = {
  id: string;
  message: string;
  href?: string;
  hrefLabel?: string;
};

export type CapacityState = "available" | "zero" | "not_configured" | "suspended" | "disabled" | "inactive";

export type LimitingReason =
  | "main_funding"
  | "branch_headroom"
  | "operator_headroom"
  | "not_configured"
  | "suspended"
  | "disabled"
  | "inactive"
  | "transferred"
  | "zero_cap";

export type Capacity = {
  state: CapacityState;
  amountMinor: string | null;
  limitingReason: LimitingReason;
  basis: "total_debit";
  complianceIncluded: false;
};

export type Counted = { count: number; principalMinor: string } | null;

export type SendWindow = {
  label: "Completed sends";
  today: Counted;
  month: Counted;
};

export type DashboardRow = {
  id: string;
  name: string;
  code: string;
  status: string;
  assignedCapMinor: string | null;
  available: Capacity;
  sentToday: Counted;
  sentMonth: Counted;
};

export type SortKey = "name" | "available" | "sentToday";

const reasonLabels: Record<LimitingReason, string> = {
  main_funding: "Limited by main-agent funding",
  branch_headroom: "Limited by the branch cap",
  operator_headroom: "Limited by this operator cap",
  not_configured: "Not configured",
  suspended: "Suspended",
  disabled: "Disabled",
  inactive: "Inactive",
  transferred: "Transferred to another branch",
  zero_cap: "Cap is zero",
};

export function limitingReasonLabel(reason: LimitingReason): string {
  return reasonLabels[reason];
}

export function displayAmount(minor: string | null, currency: string, exponent: number | null): string {
  if (minor == null) {
    return metricUnavailable;
  }
  return formatDashboardMoney(minor, currency, exponent);
}

export function unavailableReason(reason: LimitingReason): string {
  const labels: Partial<Record<LimitingReason, string>> = {
    not_configured: "No spending cap is assigned",
    suspended: "Suspended",
    disabled: "Disabled",
    inactive: "Inactive",
    transferred: "Transferred to another branch",
  };
  return labels[reason] ?? "Not available";
}

export function mainAgentNotices(input: {
  timezoneConfigured: boolean;
  canPublishSendingRules: boolean;
  fundingState: CapacityState;
  missingBranchCap: boolean;
}): DashboardNotice[] {
  const notices: DashboardNotice[] = [];
  if (!input.timezoneConfigured) {
    notices.push({
      id: "dash-notice-timezone",
      message: input.canPublishSendingRules
        ? "Sent today and sent this month are omitted because this agent has no reporting timezone. Publish the regional sending calendar for this agent."
        : "Sent today and sent this month are omitted because this agent has no reporting timezone. Ask a platform administrator to publish the regional sending calendar.",
      href: input.canPublishSendingRules ? "/platform/settings/sending-rules" : undefined,
      hrefLabel: input.canPublishSendingRules ? "Regional sending rules" : undefined,
    });
  }
  if (input.fundingState === "suspended" || input.fundingState === "inactive") {
    const suspended = input.fundingState === "suspended";
    notices.push({
      id: "dash-notice-funding",
      message: suspended
        ? "Available funding is omitted because this agent is suspended. Ask a platform administrator to restore it."
        : "Available funding is omitted because this agent is not active. Ask a platform administrator to activate it.",
    });
  } else if (input.missingBranchCap) {
    notices.push({
      id: "dash-notice-caps",
      message: "Branches without a spending limit show an em dash for available to send. The main agent gives each branch a share of its credit, and the shares together cannot exceed that credit.",
      href: "/agent/sub-agents",
      hrefLabel: "Sub-agents",
    });
  }
  return notices;
}

export function formatDashboardMoney(minor: string | null, currency: string, exponent: number | null): string {
  if (minor == null) {
    return "Not configured";
  }
  if (exponent == null) {
    return `${currency} ${minor}`;
  }
  return formatMinorUnits(minor, exponent, currency);
}

export function capacityText(capacity: Capacity, currency: string, exponent: number | null): string {
  if (capacity.amountMinor == null) {
    return limitingReasonLabel(capacity.limitingReason);
  }
  return formatDashboardMoney(capacity.amountMinor, currency, exponent);
}

export function principalText(counted: Counted, currency: string, exponent: number | null): string {
  if (counted == null) {
    return "Not configured";
  }
  return formatDashboardMoney(counted.principalMinor, currency, exponent);
}

export function countText(counted: Counted): string {
  if (counted == null) {
    return "Not configured";
  }
  return String(counted.count);
}

export function visibleReport<T extends { membershipId: string }>(
  membershipId: string,
  loaded: { membershipId: string; body: T } | null,
): T | null {
  if (!loaded || loaded.membershipId !== membershipId) {
    return null;
  }
  return loaded.body;
}

export function filterDashboardRows(rows: DashboardRow[], query: string): DashboardRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return rows;
  }
  return rows.filter((row) => `${row.name} ${row.code}`.toLowerCase().includes(needle));
}

export function sortDashboardRows(rows: DashboardRow[], key: SortKey): DashboardRow[] {
  const copy = [...rows];
  copy.sort((left, right) => {
    if (key === "name") {
      return left.name.localeCompare(right.name) || left.code.localeCompare(right.code);
    }
    if (key === "available") {
      return compareMinor(left.available.amountMinor, right.available.amountMinor) || left.name.localeCompare(right.name);
    }
    return compareMinor(left.sentToday?.principalMinor ?? null, right.sentToday?.principalMinor ?? null) || left.name.localeCompare(right.name);
  });
  return copy;
}

function compareMinor(left: string | null, right: string | null): number {
  if (left == null && right == null) {
    return 0;
  }
  if (left == null) {
    return 1;
  }
  if (right == null) {
    return -1;
  }
  const a = BigInt(left);
  const b = BigInt(right);
  if (a === b) {
    return 0;
  }
  return a > b ? -1 : 1;
}

export function refreshedLabel(asOf: string, timezone: string | null): string {
  const date = new Date(asOf);
  if (Number.isNaN(date.getTime())) {
    return asOf;
  }
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone ?? "UTC",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
