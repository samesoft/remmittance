import { z } from "zod";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  .max(200);
const phone = z.string().trim().min(1).max(32);
const timezone = z.string().trim().min(1).max(64);
const line = z.string().trim().min(1).max(200);

export const platformCompanySchema = z.object({
  legalName: line,
  tradingName: z.string().trim().max(200).optional(),
  registrationNumber: z.string().trim().max(64).optional(),
  email,
  phone,
  addressLine1: line,
  addressLine2: z.string().trim().max(200).optional(),
  locality: z.string().trim().min(1).max(120),
  region: z.string().trim().max(120).optional(),
  postalCode: z.string().trim().max(32).optional(),
  countryCode,
  timezone,
  defaultCurrencyCode: z.string().trim().toUpperCase().length(3),
});

export const registerMainAgentSchema = z.object({
  code: z.string().trim().min(1).max(64),
  legalName: line,
  tradingName: z.string().trim().max(200).optional(),
  registrationNumber: z.string().trim().max(64).optional(),
  email,
  phone,
  timezone,
  addressLine1: line,
  addressLine2: z.string().trim().max(200).optional(),
  locality: z.string().trim().min(1).max(120),
  region: z.string().trim().max(120).optional(),
  postalCode: z.string().trim().max(32).optional(),
  countryCode,
  administratorName: line,
  administratorEmail: email,
});

export const updateMainAgentSchema = registerMainAgentSchema.omit({
  code: true,
  administratorName: true,
  administratorEmail: true,
});

export type PlatformCompanyInput = z.infer<typeof platformCompanySchema>;
export type RegisterMainAgentInput = z.infer<typeof registerMainAgentSchema>;
export type UpdateMainAgentInput = z.infer<typeof updateMainAgentSchema>;
