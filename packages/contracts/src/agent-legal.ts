import { z } from "zod";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const code = z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,40}$/);
const requirement = z.enum(["REQUIRED", "OPTIONAL", "NOT_APPLICABLE"]);
const relationship = z.enum(["BRANCH_OF_MAIN_AGENT", "SEPARATELY_REGISTERED_SUB_AGENT"]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

export const mainLegalProfileSchema = z.object({
  legalName: text(160),
  tradingName: optionalText(160),
  email: z.string().trim().regex(/^[^@\s]+@[^@\s]+$/),
  phone: text(32),
  addressLine1: text(200),
  addressLine2: optionalText(200),
  locality: text(120),
  region: optionalText(80),
  postalCode: optionalText(32),
  countryCode,
}).strict();

export const subLegalProfileSchema = z.object({
  outletName: text(160),
  legalRelationship: relationship,
  legalName: optionalText(160),
  email: optionalText(160),
  phone: optionalText(32),
  addressLine1: text(200),
  addressLine2: optionalText(200),
  locality: text(120),
  region: optionalText(80),
  postalCode: optionalText(32),
  countryCode,
}).strict();

export const organizationRegistrationSchema = z.object({
  subAgentId: z.string().uuid().nullable().optional(),
  registrationType: code,
  issuingAuthority: text(160),
  jurisdictionCountry: countryCode,
  jurisdictionRegion: optionalText(80),
  identifier: text(80),
  issuedOn: date,
  expiresOn: date,
}).strict();

export const registrationDocumentSchema = z.object({
  documentCode: code,
  fileName: text(160),
}).strict();

export const agentRequirementSchema = z.object({
  title: text(120),
  jurisdictionCountry: countryCode.nullable().optional(),
  jurisdictionRegion: optionalText(80),
  jurisdictionBasis: z.enum(["BUSINESS_REGISTRATION", "OUTLET_OPERATION"]),
  entityType: z.enum(["MAIN_AGENT", "SUB_AGENT"]),
  legalRelationship: relationship.nullable().optional(),
  noDocumentsRequired: z.boolean(),
  expiryRestriction: z.enum(["NONE", "BLOCK_NEW_TRANSFERS"]).optional(),
  demonstration: z.boolean().optional(),
  items: z.array(z.object({
    kind: z.enum(["REGISTRATION", "DOCUMENT"]),
    code,
    requirement,
  }).strict()).min(1).max(20),
}).strict();

export const effectiveRequirementQuerySchema = z.object({
  country: countryCode,
  region: z.string().trim().min(1).max(80).optional(),
  basis: z.enum(["BUSINESS_REGISTRATION", "OUTLET_OPERATION"]),
  entity: z.enum(["MAIN_AGENT", "SUB_AGENT"]),
  relationship: relationship.optional(),
}).strict();
