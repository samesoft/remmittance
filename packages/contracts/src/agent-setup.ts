import { z } from "zod";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const code = z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,40}$/);
const relationship = z.enum(["BRANCH_OF_MAIN_AGENT", "SEPARATELY_REGISTERED_SUB_AGENT"]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

export const agentSetupDraftSchema = z.object({
  legalName: optionalText(160),
  tradingName: optionalText(160),
  outletName: optionalText(160),
  legalRelationship: relationship.nullable().optional(),
  email: optionalText(160),
  phone: optionalText(32),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  locality: optionalText(120),
  region: optionalText(80),
  postalCode: optionalText(32),
  countryCode: countryCode.nullable().optional(),
  operatingCountry: countryCode.nullable().optional(),
}).strict();

export const agentSetupRegistrationSchema = z.object({
  subAgentId: z.string().uuid().nullable().optional(),
  registrationType: code,
  issuingAuthority: text(160),
  identifier: text(80),
  issuedOn: date,
  expiresOn: date,
}).strict();

export const agentSetupUploadSchema = z.object({
  subAgentId: z.string().uuid().nullable().optional(),
  registrationId: z.string().uuid().nullable().optional(),
  documentCode: code,
  fileName: text(160),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]),
  byteSize: z.number().int().positive().max(10_485_760),
  previousDocumentId: z.string().uuid().nullable().optional(),
}).strict();

export const agentLegalDecisionSchema = z.object({
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED"]),
  note: optionalText(400),
}).strict();

export const agentReviewGrantSchema = z.object({
  appUserId: z.string().uuid(),
}).strict();
