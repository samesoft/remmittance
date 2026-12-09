import { z } from "zod";

const countryCode = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const requirement = z.enum(["REQUIRED", "OPTIONAL", "HIDDEN", "CONDITIONAL"]);
const employmentStatus = z.enum(["employed", "unemployed", "self_employed", "student", "retired", "other"]);

export const customerFormFieldSchema = z.object({
  fieldKey: z.enum([
    "first_name",
    "middle_name",
    "last_name",
    "date_of_birth",
    "residential_address",
    "nationality",
    "occupation",
    "employment_status",
    "employer_name",
    "mobile",
  ]),
  label: z.string().trim().min(1).max(80),
  requirement,
  conditionField: z.literal("employment_status").nullable().optional(),
  conditionEquals: employmentStatus.nullable().optional(),
});

export const customerFormDocumentSchema = z.object({
  documentType: z.enum(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"]),
  requirement: z.enum(["REQUIRED", "OPTIONAL"]),
  sides: z.enum(["FRONT", "FRONT_AND_BACK"]).optional(),
});

export const createCustomerFormSchema = z.object({
  title: z.string().trim().min(1).max(120),
  scopeCountry: countryCode.nullable(),
  scopeRegion: z.string().trim().min(1).max(80).nullable(),
  intakeRole: z.enum(["SENDER", "RECEIVER"]),
  fields: z.array(customerFormFieldSchema).length(10),
  documents: z.array(customerFormDocumentSchema).max(4),
}).strict();

export const updateCustomerFormSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  fields: z.array(customerFormFieldSchema).length(10),
  documents: z.array(customerFormDocumentSchema).max(4),
  countries: z.array(countryCode).max(80).optional(),
}).strict();

export const startIntakeSchema = z.object({
  residenceCountry: countryCode.optional(),
  residenceRegion: z.string().trim().min(1).max(80).nullable().optional(),
  intakeRole: z.enum(["SENDER", "RECEIVER"]).optional(),
  capture: z.enum(["device", "whatsapp"]).optional(),
  whatsappE164: z.string().trim().max(16).optional(),
  consent: z.boolean().optional(),
  remittanceId: z.string().uuid().optional(),
}).strict();

export const intakeDraftSchema = z.object({
  firstName: z.string().max(80).nullable().optional(),
  middleName: z.string().max(80).nullable().optional(),
  lastName: z.string().max(80).nullable().optional(),
  mobile: z.string().max(16).nullable().optional(),
  residenceCountry: countryCode.nullable().optional(),
  residenceRegion: z.string().trim().min(1).max(80).nullable().optional(),
  answers: z.record(z.string(), z.string().max(500)).optional(),
  confirmNames: z.boolean().optional(),
  givenNameConfirmed: z.boolean().optional(),
  documentType: z.enum(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"]).optional(),
  issuingCountry: countryCode.optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  documentNumber: z.string().regex(/^[A-Za-z0-9]{4,32}$/).optional(),
}).strict();

export const legalNameSchema = z.object({
  legalName: z.string().trim().min(1).max(160),
}).strict();
