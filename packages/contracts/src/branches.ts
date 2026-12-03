import { z } from "zod";
import { normalizeBusinessPhone } from "./phone";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const email = z.string().trim().toLowerCase().regex(emailPattern).max(200);
const optionalEmail = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  email.optional(),
);
const optionalLine = z.string().trim().max(200).optional();
const optionalCallingCountry = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
);

export const createSubAgentSchema = z
  .object({
    code: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(200),
    email: optionalEmail,
    phone: z.string().trim().max(40),
    phoneCountry: optionalCallingCountry,
    timezone: z.string().trim().min(1).max(64),
    addressLine1: optionalLine,
    addressLine2: optionalLine,
    locality: z.string().trim().max(120).optional(),
    region: z.string().trim().max(120).optional(),
    postalCode: z.string().trim().max(32).optional(),
    countryCode: z.string().trim().max(2).optional(),
    copyMainAgentAddress: z.boolean(),
    administratorName: z.string().trim().min(1).max(200),
    administratorEmail: optionalEmail,
    administratorUsername: z.string().trim().toLowerCase().optional(),
    administratorPassword: z.string().optional(),
    sendInvitation: z.boolean().optional(),
  })
  .superRefine((value, context) => {
    const phone = normalizeBusinessPhone(value.phone, value.phoneCountry);
    if (!phone.ok) {
      context.addIssue({ code: "custom", path: ["phone"], message: phone.reason });
    } else if (!phone.e164) {
      context.addIssue({ code: "custom", path: ["phone"], message: "required" });
    }
    if (value.sendInvitation) {
      if (!value.administratorEmail) {
        context.addIssue({ code: "custom", path: ["administratorEmail"], message: "required" });
      }
    } else {
      const username = value.administratorUsername?.trim().toLowerCase() ?? "";
      const password = value.administratorPassword ?? "";
      if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(username)) {
        context.addIssue({
          code: "custom",
          path: ["administratorUsername"],
          message: username.length === 0 ? "Enter the username." : "Use 2 to 32 characters: letters, numbers, and . _ -.",
        });
      }
      if (password.length < 8 || password.length > 72) {
        context.addIssue({
          code: "custom",
          path: ["administratorPassword"],
          message: password.length === 0 ? "Enter the temporary password." : "Use a temporary password of at least 8 characters.",
        });
      } else if (username.length > 0 && password.toLowerCase() === username) {
        context.addIssue({
          code: "custom",
          path: ["administratorPassword"],
          message: "The temporary password cannot match the username.",
        });
      }
    }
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
  })
  .transform((value) => {
    const phone = normalizeBusinessPhone(value.phone, value.phoneCountry);
    const { phoneCountry: _phoneCountry, ...rest } = value;
    return { ...rest, phone: phone.ok && phone.e164 ? phone.e164 : value.phone };
  });

export const updateSubAgentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: optionalEmail,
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
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/),
    password: z.string().min(1).max(72),
  })
  .strict();

export const updateInvitedPasswordSchema = z
  .object({
    token: z.string().trim().regex(/^[0-9a-f]{64}$/),
    password: z.string().min(1).max(72),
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

export const createInvitedAccountSchema = z
  .object({
    token: z.string().trim().regex(/^[0-9a-f]{64}$/),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/),
    password: z.string().min(1).max(72),
  })
  .strict();

export type CreateSubAgentInput = z.infer<typeof createSubAgentSchema>;
export type UpdateSubAgentInput = z.infer<typeof updateSubAgentSchema>;
export type CreateBranchUserInput = z.infer<typeof createBranchUserSchema>;
export type UpdateTenantUserInput = z.infer<typeof updateTenantUserSchema>;
export type UpdateBranchUserInput = z.infer<typeof updateBranchUserSchema>;
