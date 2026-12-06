import { matchPublishedRequirement, type ImportRequirementItem, type PublishedRequirementVersion } from "./agent-import";
import { createSubAgentSchema, type CreateSubAgentInput } from "./branches";

export type BranchCreateField =
  | "code"
  | "name"
  | "email"
  | "phone"
  | "timezone"
  | "addressLine1"
  | "addressLine2"
  | "locality"
  | "region"
  | "postalCode"
  | "countryCode"
  | "administratorName"
  | "administratorEmail"
  | "administratorUsername"
  | "administratorPassword"
  | "confirmPassword";

export type BranchFieldRule = {
  key: BranchCreateField;
  required: boolean;
  optional: boolean;
};

export type BranchCreateBody = {
  code: string;
  name: string;
  email?: string;
  phone: string;
  phoneCountry?: string;
  timezone: string;
  addressLine1?: string;
  addressLine2?: string;
  locality?: string;
  region?: string;
  postalCode?: string;
  countryCode?: string;
  copyMainAgentAddress: boolean;
  administratorName: string;
  administratorEmail?: string;
  administratorUsername?: string;
  administratorPassword?: string;
  confirmPassword?: string;
  sendInvitation?: boolean;
};

export type OutletCreateContext = {
  publishedRegions: string[];
  regionRequired: boolean;
  later: ImportRequirementItem[];
  note: string;
};

const fieldOrder: BranchCreateField[] = [
  "code",
  "name",
  "timezone",
  "administratorName",
  "administratorUsername",
  "administratorPassword",
  "confirmPassword",
  "administratorEmail",
  "email",
  "phone",
  "countryCode",
  "locality",
  "addressLine1",
  "addressLine2",
  "region",
  "postalCode",
];

const labels: Record<BranchCreateField, string> = {
  code: "Branch code",
  name: "Branch name",
  email: "Business email",
  phone: "Business phone",
  timezone: "Timezone",
  addressLine1: "Address line 1",
  addressLine2: "Address line 2",
  locality: "City",
  region: "Region",
  postalCode: "Postal code",
  countryCode: "Operating country",
  administratorName: "Administrator name",
  administratorEmail: "Administrator email",
  administratorUsername: "Username",
  administratorPassword: "Temporary password",
  confirmPassword: "Confirm temporary password",
};

type FieldIssue = { path: ReadonlyArray<PropertyKey>; code?: string; message: string };

export function branchCreateFields(input: {
  copyMainAgentAddress: boolean;
  publishedRegions: readonly string[];
}): BranchFieldRule[] {
  const addressRequired = !input.copyMainAgentAddress;
  const regionRequired = input.publishedRegions.length > 0;
  return [
    { key: "code", required: true, optional: false },
    { key: "name", required: true, optional: false },
    { key: "timezone", required: true, optional: false },
    { key: "administratorName", required: true, optional: false },
    { key: "administratorUsername", required: true, optional: false },
    { key: "administratorPassword", required: true, optional: false },
    { key: "confirmPassword", required: true, optional: false },
    { key: "administratorEmail", required: false, optional: true },
    { key: "email", required: false, optional: true },
    { key: "phone", required: true, optional: false },
    { key: "countryCode", required: addressRequired, optional: false },
    { key: "addressLine1", required: addressRequired, optional: false },
    { key: "addressLine2", required: false, optional: true },
    { key: "locality", required: addressRequired, optional: false },
    { key: "region", required: regionRequired, optional: !regionRequired },
    { key: "postalCode", required: false, optional: true },
  ];
}

export function branchRegionIssue(region: string, publishedRegions: readonly string[]): string | null {
  if (publishedRegions.length === 0) {
    return null;
  }
  const value = region.trim();
  if (!value) {
    return "Enter the region. A published outlet rule for this country depends on a region.";
  }
  if (!publishedRegions.includes(value)) {
    return "Use a region named on a published outlet rule for this country.";
  }
  return null;
}

export function outletCreateContext(
  versions: readonly PublishedRequirementVersion[],
  countryCode: string,
  region: string,
): OutletCreateContext {
  const country = countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) {
    return {
      publishedRegions: [],
      regionRequired: false,
      later: [],
      note: "Select the operating country to see which address fields this country requires. Registrations and documents for activation are collected during onboarding. They are not required to create the branch.",
    };
  }
  const matched = matchPublishedRequirement(versions, {
    countryCode: country,
    region: region.trim() || null,
    entityType: "SUB_AGENT",
    legalRelationship: "BRANCH_OF_MAIN_AGENT",
  });
  const regionRequired = matched.publishedRegions.length > 0;
  if (regionRequired && region.trim().length === 0) {
    return {
      publishedRegions: matched.publishedRegions,
      regionRequired,
      later: [],
      note: "A published outlet rule for this country depends on the region. Choose that region to create the branch. Registrations and documents are completed during onboarding, not on this form.",
    };
  }
  if (!matched.rule) {
    return {
      publishedRegions: matched.publishedRegions,
      regionRequired,
      later: [],
      note: "No published activation checklist matches this operating country for a branch of the main agent. Creating the branch does not require those documents. Activation is a separate action and does not create a branch cap.",
    };
  }
  return {
    publishedRegions: matched.publishedRegions,
    regionRequired,
    later: matched.rule.items,
    note: matched.rule.noDocumentsRequired
      ? "This country does not require documents for activation. Any registrations below are completed during onboarding. They are not required to create the branch, and creating it does not activate it or create a branch cap."
      : "These registrations and documents are completed during onboarding, before activation. They are not required to create the branch. Creating the branch does not activate it or create a branch cap.",
  };
}

export function branchCreateFieldErrors(
  issues: readonly FieldIssue[],
  body: { email?: unknown; phone?: unknown; administratorEmail?: unknown; timezone?: unknown },
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "");
    if (!key || errors[key] || !(key in labels)) {
      continue;
    }
    errors[key] = messageFor(key as BranchCreateField, issue, body);
  }
  return errors;
}

export function branchCreateErrors(body: BranchCreateBody, publishedRegions: readonly string[]): Record<string, string> {
  const parsed = createSubAgentSchema.safeParse(body);
  const errors = parsed.success ? {} : branchCreateFieldErrors(parsed.error.issues, body);
  const regionMessage = branchRegionIssue(body.region ?? "", publishedRegions);
  if (regionMessage) {
    errors.region = regionMessage;
  }
  if (!body.sendInvitation && (body.administratorPassword ?? "") !== (body.confirmPassword ?? "")) {
    errors.confirmPassword = "Enter the temporary password the same way in both fields.";
  }
  return errors;
}

export function firstBranchField(errors: Record<string, string>): BranchCreateField | null {
  return fieldOrder.find((key) => errors[key]) ?? null;
}

export function savedBranchPhone(body: BranchCreateBody): string | null {
  const parsed = createSubAgentSchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  const saved: CreateSubAgentInput = parsed.data;
  return saved.phone;
}

function messageFor(key: BranchCreateField, issue: FieldIssue, body: { email?: unknown; phone?: unknown; administratorEmail?: unknown; timezone?: unknown }): string {
  const label = labels[key];
  const raw =
    key === "email" ? body.email
    : key === "phone" ? body.phone
    : key === "administratorEmail" ? body.administratorEmail
    : key === "timezone" ? body.timezone
    : undefined;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (key === "phone" && issue.message === "required") {
    return "Enter the business phone.";
  }
  if (key === "phone" && issue.message === "country") {
    return "Select a calling country, or enter the number in international format.";
  }
  if (key === "phone") {
    return "Enter a valid business phone.";
  }
  if (
    issue.message === "Enter the username." ||
    issue.message === "Use 2 to 32 characters: letters, numbers, and . _ -." ||
    issue.message === "Enter the temporary password." ||
    issue.message === "Use a temporary password of at least 8 characters." ||
    issue.message === "The temporary password cannot match the username."
  ) {
    return issue.message;
  }
  if ((key === "email" || key === "administratorEmail") && text.length === 0) {
    return `Enter the ${label.toLowerCase()}.`;
  }
  if (key === "email" || key === "administratorEmail") {
    return `Enter a valid ${label.toLowerCase()}.`;
  }
  if (key === "timezone" && text.length === 0) {
    return "Select a timezone.";
  }
  if (key === "countryCode") {
    return "Select the operating country.";
  }
  if (key === "addressLine1") {
    return "Enter address line 1.";
  }
  if (issue.code === "too_big") {
    return `${label} is too long.`;
  }
  if (key === "locality") {
    return "Select a city.";
  }
  if (issue.message === "required" || text.length === 0) {
    return `Enter the ${label.toLowerCase()}.`;
  }
  return `Enter a valid ${label.toLowerCase()}.`;
}
