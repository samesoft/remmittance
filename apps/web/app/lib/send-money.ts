import type { CounterTransfer } from "./counter-transfer";

export type WorkplaceLoad =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      currencyCode: string | null;
      currencyExponent: number | null;
      countryCode: string | null;
      missing: string[];
    };

const clearedQuote = { amount: "", purposeCode: "", explanation: "" };

export function applySender(draft: CounterTransfer, sender: CounterTransfer["sender"]): CounterTransfer {
  return { ...draft, sender, receiver: null, ...clearedQuote };
}

export function applyReceiver(draft: CounterTransfer, receiver: CounterTransfer["receiver"]): CounterTransfer {
  return { ...draft, receiver, ...clearedQuote };
}

export function clearTransferParties(draft: CounterTransfer): CounterTransfer {
  return { ...draft, sender: null, receiver: null, ...clearedQuote };
}

export function classifyWorkplace(result: {
  ok: boolean;
  data?: { currencyCode: string | null; currencyExponent: number | null; countryCode?: string | null };
}): WorkplaceLoad {
  if (!result.ok || !result.data) {
    return { status: "error" };
  }
  const missing: string[] = [];
  if (!result.data.currencyCode) {
    missing.push("a sending currency");
  }
  const countryCode = result.data.countryCode?.trim().toUpperCase() ?? "";
  return {
    status: "ready",
    currencyCode: result.data.currencyCode,
    currencyExponent: result.data.currencyExponent,
    countryCode: /^[A-Z]{2}$/.test(countryCode) ? countryCode : null,
    missing,
  };
}

export function setupBanner(missing: string[]): string {
  return `Transfers unavailable: this workspace needs ${missing.join(" and ")}.`;
}

export function canReviewTransfer(setup: WorkplaceLoad): boolean {
  return setup.status === "ready" && setup.missing.length === 0 && setup.currencyCode !== null;
}

export function maskMobile(value: string | null): string {
  if (!value) {
    return "No mobile on file";
  }
  const digits = value.replace(/\D/g, "");
  return digits.length >= 4 ? `Mobile ending ${digits.slice(-4)}` : "No mobile on file";
}

export function transferOutcomeLabel(status: string): string {
  if (status === "PENDING_COMPLIANCE") {
    return "Pending compliance review";
  }
  if (status === "PAID") {
    return "Sent";
  }
  return "Submitted";
}
