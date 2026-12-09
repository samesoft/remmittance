export const givenNameReviewReasons = ["mismatch", "incomplete", "ambiguous_split", "unreadable"] as const;
export type GivenNameReviewReason = (typeof givenNameReviewReasons)[number];

export type GivenNameReview = {
  printed: string | null;
  machine: string | null;
  needsReview: boolean;
  reason: GivenNameReviewReason | null;
};

const printedName = /^[\p{L}\p{M}][\p{L}\p{M} .'’ʼ-]*$/u;

/** The printed given names, unchanged apart from surrounding space. Unreadable text is null. */
export function verbatimGivenName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.length > 80 || !printedName.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/** Comparison form only. Accents and punctuation fold; the stored spelling is never this string. */
export function normalizeGivenName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’ʼ]/g, "")
    .replace(/[-‐‑‒–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function compareGivenNames(
  printedRaw: string | null,
  machineRaw: string | null,
  flags: { mrzPresent: boolean; incomplete: boolean; ambiguous: boolean },
): GivenNameReview {
  const printed = verbatimGivenName(printedRaw);
  const machine = machineRaw?.replace(/\s+/g, " ").trim() || null;
  if (!printed) {
    return { printed: null, machine, needsReview: true, reason: "unreadable" };
  }
  if (!flags.mrzPresent) {
    return { printed, machine: null, needsReview: false, reason: null };
  }
  if (flags.incomplete || !machine) {
    return { printed, machine, needsReview: true, reason: "incomplete" };
  }
  if (flags.ambiguous) {
    return { printed, machine, needsReview: true, reason: "ambiguous_split" };
  }
  if (normalizeGivenName(printed) !== normalizeGivenName(machine)) {
    return { printed, machine, needsReview: true, reason: "mismatch" };
  }
  return { printed, machine, needsReview: false, reason: null };
}

/** A correction the operator already typed stays in place when a later reading arrives. */
export function retainConfirmedGivenName(input: { current: string; edited: boolean; incoming: string | null }): string {
  if (input.edited) {
    return input.current;
  }
  const next = input.incoming?.trim() ?? "";
  return next || input.current;
}

/** Reopening uses the spelling that was saved, including a correction. */
export function reopenGivenName(saved: string | null | undefined, suggestion: string | null | undefined): string {
  const confirmed = saved?.trim() ?? "";
  if (confirmed) {
    return confirmed;
  }
  return suggestion?.trim() ?? "";
}

export function givenNameSaveAllowed(input: { firstName: string; needsReview: boolean; confirmed: boolean }): boolean {
  if (!input.firstName.trim()) {
    return false;
  }
  if (input.needsReview && !input.confirmed) {
    return false;
  }
  return true;
}
