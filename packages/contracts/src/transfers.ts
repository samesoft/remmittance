import { z } from "zod";

export const transferDraftSchema = z.object({
  senderCustomerId: z.uuid(),
  receiverCustomerId: z.uuid(),
  sourceAmountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  feeMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const providerCallbackSchema = z.object({
  eventId: z.string().trim().min(1).max(200),
  idempotencyKey: z.string().trim().min(1).max(200),
  outcome: z.enum(["succeeded", "failed", "unknown"]),
  amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
