import { z } from "zod";

const code = z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,40}$/);

export const receiptIssuerDraftSchema = z.object({
  outletSubAgentId: z.string().uuid().nullable(),
  receiptType: z.enum(["SEND", "PAYOUT"]),
  issuerSubAgentId: z.string().uuid().nullable(),
  showLegalName: z.boolean(),
  showTradingName: z.boolean(),
  showIssuerAddress: z.boolean(),
  showOutletName: z.boolean(),
  showOutletAddress: z.boolean(),
  registrationCodes: z.array(code).max(12),
  notice: z.string().trim().max(400).nullable(),
}).strict().refine((value) => value.outletSubAgentId !== null || value.issuerSubAgentId === null, {
  path: ["issuerSubAgentId"],
});

export const receiptTypeQuerySchema = z.object({
  type: z.enum(["SEND", "PAYOUT"]),
}).strict();
