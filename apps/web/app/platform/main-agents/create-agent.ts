export type TabId = "business" | "address" | "administrator" | "review";

export type Draft = {
  code: string;
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  email: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  administratorName: string;
  administratorUsername: string;
  administratorPassword: string;
  confirmPassword: string;
};

export type ChecklistItem = {
  kind: "REGISTRATION" | "DOCUMENT";
  code: string;
  requirement: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE";
};

export type ChecklistPreview = {
  outcome: "configuration_needed" | "ready";
  noDocumentsRequired: boolean;
  items: ChecklistItem[];
};

export type RequirementVersion = {
  status: string;
  jurisdictionCountry: string | null;
  jurisdictionRegion: string | null;
  jurisdictionBasis: string;
  entityType: string;
  legalRelationship: string | null;
};

export type Issue = {
  key: keyof Draft;
  tab: TabId;
  message: string;
};

export type CreateField = {
  key: keyof Draft;
  tab: TabId;
  label: string;
  required: boolean;
  max: number;
};

const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function emptyDraft(): Draft {
  return {
    code: "",
    legalName: "",
    tradingName: "",
    registrationNumber: "",
    email: "",
    phone: "",
    timezone: "UTC",
    addressLine1: "",
    addressLine2: "",
    locality: "",
    region: "",
    postalCode: "",
    countryCode: "",
    administratorName: "",
    administratorUsername: "",
    administratorPassword: "",
    confirmPassword: "",
  };
}

export function publishedRegions(versions: RequirementVersion[], country: string): string[] {
  const names = new Set<string>();
  for (const version of versions) {
    const region = version.jurisdictionRegion?.trim() ?? "";
    if (
      version.status === "PUBLISHED" &&
      version.entityType === "MAIN_AGENT" &&
      version.jurisdictionBasis === "BUSINESS_REGISTRATION" &&
      version.legalRelationship === null &&
      version.jurisdictionCountry === country &&
      region.length > 0
    ) {
      names.add(region);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

export function requirementGate(country: string, regions: string[], region = ""): "needs_country" | "needs_region" | "ready_to_query" {
  if (!/^[A-Z]{2}$/.test(country)) {
    return "needs_country";
  }
  if (regions.length > 0 && region.trim().length === 0) {
    return "needs_region";
  }
  return "ready_to_query";
}

export function registrationRequired(checklist: ChecklistPreview | null, gate: ReturnType<typeof requirementGate>): boolean {
  if (gate !== "ready_to_query" || checklist?.outcome !== "ready") {
    return false;
  }
  return checklist.items.some((item) => item.kind === "REGISTRATION" && item.requirement === "REQUIRED");
}

export function laterDocuments(checklist: ChecklistPreview | null): ChecklistItem[] {
  if (checklist?.outcome !== "ready") {
    return [];
  }
  return checklist.items.filter((item) => item.kind === "DOCUMENT");
}

export function createFields(input: { regionRequired: boolean; registrationRequired: boolean }): CreateField[] {
  return [
    { key: "countryCode", tab: "business", label: "Registration country", required: true, max: 2 },
    { key: "region", tab: input.regionRequired ? "business" : "address", label: "Region", required: input.regionRequired, max: 120 },
    { key: "code", tab: "business", label: "Agent code", required: true, max: 64 },
    { key: "legalName", tab: "business", label: "Legal name", required: true, max: 200 },
    { key: "tradingName", tab: "business", label: "Trading name", required: false, max: 200 },
    { key: "registrationNumber", tab: "business", label: "Registration number", required: input.registrationRequired, max: 64 },
    { key: "email", tab: "address", label: "Business email", required: true, max: 200 },
    { key: "phone", tab: "address", label: "Phone", required: true, max: 32 },
    { key: "timezone", tab: "address", label: "Timezone", required: true, max: 64 },
    { key: "addressLine1", tab: "address", label: "Address line 1", required: true, max: 200 },
    { key: "addressLine2", tab: "address", label: "Address line 2", required: false, max: 200 },
    { key: "locality", tab: "address", label: "City", required: true, max: 120 },
    { key: "postalCode", tab: "address", label: "Postal code", required: false, max: 32 },
    { key: "administratorName", tab: "administrator", label: "Administrator name", required: true, max: 200 },
    { key: "administratorUsername", tab: "administrator", label: "Username", required: true, max: 32 },
    { key: "administratorPassword", tab: "administrator", label: "Temporary password", required: true, max: 72 },
    { key: "confirmPassword", tab: "administrator", label: "Confirm temporary password", required: true, max: 72 },
  ];
}

const usernamePattern = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export function validateCreateAgent(
  draft: Draft,
  input: { regionRequired: boolean; registrationRequired: boolean },
): Issue[] {
  const issues: Issue[] = [];
  for (const field of createFields(input)) {
    const value = draft[field.key].trim();
    if (field.required && value.length === 0) {
      issues.push({
        key: field.key,
        tab: field.tab,
        message: field.key === "countryCode" || field.key === "region" ? `Select the ${field.label.toLowerCase()}.` : `Enter the ${field.label.toLowerCase()}.`,
      });
      continue;
    }
    if (value.length > field.max) {
      issues.push({ key: field.key, tab: field.tab, message: `${field.label} must be ${field.max} characters or fewer.` });
      continue;
    }
    if (field.key === "email" && value.length > 0 && !emailPattern.test(value)) {
      issues.push({ key: field.key, tab: field.tab, message: `Enter a valid ${field.label.toLowerCase()}.` });
    }
    if (field.key === "administratorUsername" && value.length > 0 && !usernamePattern.test(value.toLowerCase())) {
      issues.push({ key: field.key, tab: field.tab, message: "Use 2 to 32 characters: letters, numbers, and . _ -." });
    }
    if (field.key === "administratorPassword" && value.length > 0 && value.length < 8) {
      issues.push({ key: field.key, tab: field.tab, message: "Use a temporary password of at least 8 characters." });
    }
    if (field.key === "countryCode" && value.length > 0 && !/^[A-Z]{2}$/.test(value)) {
      issues.push({ key: field.key, tab: field.tab, message: "Select the registration country." });
    }
  }
  const username = draft.administratorUsername.trim().toLowerCase();
  if (
    draft.administratorPassword.length > 0 &&
    username.length > 0 &&
    draft.administratorPassword.toLowerCase() === username &&
    !issues.some((issue) => issue.key === "administratorPassword")
  ) {
    issues.push({
      key: "administratorPassword",
      tab: "administrator",
      message: "The temporary password cannot match the username.",
    });
  }
  if (draft.administratorPassword !== draft.confirmPassword && !issues.some((issue) => issue.key === "confirmPassword" && issue.message.startsWith("Enter the"))) {
    issues.push({
      key: "confirmPassword",
      tab: "administrator",
      message: "Enter the temporary password the same way in both fields.",
    });
  }
  return issues;
}
