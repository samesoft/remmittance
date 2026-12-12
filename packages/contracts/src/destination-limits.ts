import { z } from "zod";

/** Principal above the destination limit waits for the main agent. An equal amount does not. */
export function destinationLimitDecision(
  principalMinor: number,
  limitMinor: number | null,
): "CONTINUE" | "REQUIRE_MAIN_AGENT" {
  if (limitMinor === null) {
    return "CONTINUE";
  }
  if (!Number.isSafeInteger(principalMinor) || !Number.isSafeInteger(limitMinor) || limitMinor <= 0) {
    return "CONTINUE";
  }
  return principalMinor > limitMinor ? "REQUIRE_MAIN_AGENT" : "CONTINUE";
}

/**
 * Monthly cap for one destination. priorMinor is that sender's reserved principal
 * to this destination in the tenant month. Sends to other countries are not included.
 * An equal total continues.
 */
export function destinationMonthlyDecision(
  principalMinor: number,
  priorMinor: number,
  capMinor: number | null,
): "CONTINUE" | "REQUIRE_MAIN_AGENT" {
  if (capMinor === null) {
    return "CONTINUE";
  }
  if (
    !Number.isSafeInteger(principalMinor)
    || !Number.isSafeInteger(priorMinor)
    || !Number.isSafeInteger(capMinor)
    || principalMinor <= 0
    || priorMinor < 0
    || capMinor <= 0
  ) {
    return "CONTINUE";
  }
  return priorMinor + principalMinor > capMinor ? "REQUIRE_MAIN_AGENT" : "CONTINUE";
}

export const destinationLimitSaveSchema = z
  .object({
    countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    limitMinor: z.number().int().positive().max(100_000_000_000),
    monthlyLimitMinor: z.number().int().positive().max(100_000_000_000).nullable().optional(),
  })
  .strict();

export const destinationLimitPreviewSchema = z
  .object({
    countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    sourceAmountMinor: z.number().int().positive().max(100_000_000_000),
    currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    senderCustomerId: z.string().uuid().optional(),
  })
  .strict();

export const destinationReviewDecisionSchema = z
  .object({
    action: z.enum(["APPROVE", "REJECT"]),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export type DestinationLimitSave = z.infer<typeof destinationLimitSaveSchema>;
export type DestinationLimitPreviewInput = z.infer<typeof destinationLimitPreviewSchema>;
export type DestinationReviewDecisionInput = z.infer<typeof destinationReviewDecisionSchema>;
