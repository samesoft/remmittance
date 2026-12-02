import { z } from "zod";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  .max(200);
const optionalLine = z.string().trim().max(200).optional();

export const createSubAgentSchema = z
  .object({
    code: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(200),
    email,
    phone: z.string().trim().min(1).max(32),
    timezone: z.string().trim().min(1).max(64),
    addressLine1: optionalLine,
    addressLine2: optionalLine,
    locality: z.string().trim().max(120).optional(),
    region: z.string().trim().max(120).optional(),
    postalCode: z.string().trim().max(32).optional(),
    countryCode: z.string().trim().max(2).optional(),
    copyMainAgentAddress: z.boolean(),
    administratorName: z.string().trim().min(1).max(200),
    administratorEmail: email,
  })
  .superRefine((value, context) => {
    if (value.copyMainAgentAddress) {
      return;
    }
    if (!value.addressLine1) {
      context.addIssue({ code: "custom", path: ["addressLine1"], message: "required" });
    }
    if (!value.locality) {
      context.addIssue({ code: "custom", path: ["locality"], message: "required" });
    }
    if (!value.countryCode || !/^[A-Za-z]{2}$/.test(value.countryCode)) {
      context.addIssue({ code: "custom", path: ["countryCode"], message: "required" });
    }
  });

export const updateSubAgentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email,
  phone: z.string().trim().min(1).max(32),
  timezone: z.string().trim().min(1).max(64),
  addressLine1: z.string().trim().min(1).max(200),
  addressLine2: optionalLine,
  locality: z.string().trim().min(1).max(120),
  region: z.string().trim().max(120).optional(),
  postalCode: z.string().trim().max(32).optional(),
  countryCode,
});

export const createBranchUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    email,
  })
  .strict();

export const staffRoleSchema = z.enum(["MAIN_AGENT_ADMIN", "SUB_AGENT_ADMIN", "OPERATOR"]);

export const updateTenantUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    role: staffRoleSchema.optional(),
  })
  .strict();

export const updateBranchUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    token: z.string().trim().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type CreateSubAgentInput = z.infer<typeof createSubAgentSchema>;
export type UpdateSubAgentInput = z.infer<typeof updateSubAgentSchema>;
export type CreateBranchUserInput = z.infer<typeof createBranchUserSchema>;
export type UpdateTenantUserInput = z.infer<typeof updateTenantUserSchema>;
export type UpdateBranchUserInput = z.infer<typeof updateBranchUserSchema>;
