import { z } from "zod";
import { isSelectableCountryCode } from "./countries";

export const updateCustomerProfileSchema = z.object({
  givenName: z.string().trim().min(1).max(80),
  middleName: z.string().trim().max(80).nullable(),
  familyName: z.string().trim().min(1).max(80),
  residenceCountry: z.string().trim().toUpperCase().refine(isSelectableCountryCode),
}).strict();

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

export const servedCustomerQuerySchema = z
  .object({
    e164: z.string().trim().regex(/^\+[1-9][0-9]{1,14}$/).optional(),
    customerReference: z.string().trim().min(1).max(64).optional(),
    membershipId: z.uuid().optional(),
    operatorId: z.uuid().optional(),
    customerId: z.uuid().optional(),
  })
  .refine((value) => Boolean(value.e164) !== Boolean(value.customerReference));

export const servedReceiverQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().trim().min(1).max(300).optional(),
  membershipId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
});

export const servedReceiverPageSchema = z.object({
  items: z.array(
    z.object({
      customerId: z.uuid(),
      givenName: z.string(),
      familyName: z.string(),
      mobile: z.string().nullable(),
      residenceCountry: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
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
