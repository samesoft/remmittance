import { z } from "zod";

export const transferDraftSchema = z.object({
  senderCustomerId: z.uuid(),
  receiverCustomerId: z.uuid(),
  sourceAmountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  feeMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  quoteId: z.uuid().optional(),
  destinationCountry: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
  destinationCity: z.string().trim().min(1).max(80).optional(),
});

export const transferQuoteRequestSchema = z.object({
  toCountry: z.string().regex(/^[A-Za-z]{2}$/),
  principalMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  chosenGrantId: z.uuid().nullable().optional(),
});

export const commissionPlanSchema = z.object({
  platformPercent: z.string().trim().min(1).max(6),
  poolPercent: z.string().trim().min(1).max(6),
  sendingSubAgentPercent: z.string().trim().min(1).max(6),
  payingAgentPercent: z.string().trim().min(1).max(6),
});

export const commissionPreviewSchema = z.object({
  feeMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const providerCallbackSchema = z.object({
  eventId: z.string().trim().min(1).max(200),
  idempotencyKey: z.string().trim().min(1).max(200),
  outcome: z.enum(["succeeded", "failed", "unknown"]),
  amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
