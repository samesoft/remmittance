import { z } from "zod";

export const adjustmentProposeSchema = z.object({
  mainAgentId: z.uuid(),
  kind: z.enum(["PREPAID_TOPUP", "CREDIT_REPAYMENT", "REVERSAL"]),
  amountMinor: z.number().int().positive().optional(),
  currencyCode: z.string().length(3).optional(),
  remittanceId: z.uuid().optional(),
  reference: z.string().trim().min(1).max(80).optional(),
});
