import { formatMinor } from "../../lib/api";

const kindLabels: Record<string, string> = {
  PREPAID_TOPUP: "Prepaid top-up",
  CREDIT_REPAYMENT: "Credit repayment",
  REVERSAL: "Reversal",
};

const statusLabels: Record<string, string> = {
  PROPOSED: "Proposed",
  POSTED: "Posted",
  REJECTED: "Rejected",
};

export function adjustmentKindLabel(kind: string): string {
  return kindLabels[kind] ?? kind;
}

export function adjustmentStatusLabel(status: string): string {
  return statusLabels[status] ?? status;
}

export function adjustmentDateText(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  const formatted = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
  return `${formatted} UTC`;
}

export function adjustmentAmountText(
  value: number | string | null | undefined,
  currency: string | null | undefined,
): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  const minor = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(minor)) {
    return "—";
  }
  const code = currency?.trim().toUpperCase() ?? "";
  if (/^[A-Z]{3}$/.test(code)) {
    return formatMinor(minor, code);
  }
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
}

export function reviewActions(
  row: { status: string; proposedBy: string },
  actorUserId: string,
): { approve: boolean; reject: boolean } {
  if (row.status !== "PROPOSED") {
    return { approve: false, reject: false };
  }
  return { approve: row.proposedBy !== actorUserId, reject: true };
}
