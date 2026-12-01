import { z } from "zod";

export const verificationSessionSchema = z.object({
  purpose: z.enum(["SEND", "PAYOUT"]),
  e164: z.string().trim().regex(/^\+[1-9][0-9]{1,14}$/),
  givenName: z.string().trim().min(1).max(100),
  familyName: z.string().trim().min(1).max(100),
  membershipId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
});

export const fakeDecisionSchema = z.object({
  decision: z.enum(["create", "reuse"]),
  customerReference: z.string().trim().min(1).max(64).optional(),
  membershipId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
  e164: z.string().trim().optional(),
});

export const mobileChangeSchema = z.object({
  e164: z.string().trim().regex(/^\+[1-9][0-9]{1,14}$/).optional(),
  asActive: z.boolean().optional(),
  membershipId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  assignedAt: z.string().optional(),
});

export const servedCustomerQuerySchema = z.object({
  e164: z.string().trim().regex(/^\+[1-9][0-9]{1,14}$/),
  membershipId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
  customerId: z.uuid().optional(),
});

export const transferQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.uuid().optional(),
  format: z.enum(["json", "csv"]).optional(),
  membershipId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
  customerId: z.uuid().optional(),
});
