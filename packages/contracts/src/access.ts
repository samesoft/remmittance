import { z } from "zod";

export const accessErrorSchema = z.object({
  error: z.enum([
    "unauthorized",
    "forbidden",
    "inactive",
    "not_found",
    "conflict",
    "invalid_request",
  ]),
});

export const provisionMainAgentSchema = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
});

export const createBranchSchema = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  mainAgentId: z.uuid().optional(),
});

export const staffGrantSchema = z.object({
  authUserId: z.uuid(),
  displayName: z.string().trim().min(1).max(200),
  subAgentId: z.uuid(),
  mainAgentId: z.uuid().optional(),
  role: z.string().trim().min(1).max(64).optional(),
  operatorId: z.uuid().optional(),
  membershipId: z.uuid().optional(),
});

export const repaymentSchema = z.object({
  amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reference: z.string().trim().min(1).max(64),
});

export const moneyAmountSchema = z.object({
  amountMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currencyCode: z
    .string()
    .trim()
    .length(3)
    .optional(),
  mainAgentId: z.uuid().optional(),
  operatorId: z.uuid().optional(),
  membershipId: z.uuid().optional(),
});

export const sessionQuerySchema = z.object({
  operatorId: z.uuid().optional(),
  membershipId: z.uuid().optional(),
  customerId: z.uuid().optional(),
});

export const principalResponseSchema = z.object({
  appUserId: z.uuid(),
  authUserId: z.uuid(),
  platformRoles: z.array(z.literal("PLATFORM_FINANCE")),
  memberships: z.array(
    z.object({
      id: z.uuid(),
      mainAgentId: z.uuid(),
      subAgentId: z.uuid(),
      role: z.enum(["MAIN_ADMIN", "BRANCH_ADMIN", "OPERATOR", "DOCUMENT_REVIEWER"]),
    }),
  ),
});

export const handledTransfersResponseSchema = z.object({
  transfers: z.array(
    z.object({
      id: z.uuid(),
      transferReference: z.string(),
    }),
  ),
});

export type AccessError = z.infer<typeof accessErrorSchema>;
export type ProvisionMainAgent = z.infer<typeof provisionMainAgentSchema>;
export type CreateBranch = z.infer<typeof createBranchSchema>;
export type StaffGrant = z.infer<typeof staffGrantSchema>;
export type MoneyAmount = z.infer<typeof moneyAmountSchema>;
