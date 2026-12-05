import {
  agentTemplateDefinition,
  countryReferenceRows,
  legalRelationshipChoices,
  registrationTypePattern,
  type AgentTemplateKind,
  type TemplateColumn,
} from "./agent-templates";

export const agentImportMaxBytes = 2 * 1024 * 1024;
export const agentImportMaxRows = 500;
export const agentImportRetentionDays = 7;

const emailPattern = /^[^@\s]+@[^@\s]+$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
// eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
const controlCharacters = /[\u0000-\u001F\u007F]/;

const countryCodes = new Set(countryReferenceRows().map((country) => country.code));

export type ImportRequirementItem = {
  kind: "REGISTRATION" | "DOCUMENT";
  code: string;
  requirement: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE";
};

export type PublishedRequirementVersion = {
  id: string;
  versionNumber: number;
  countryCode: string;
  region: string | null;
  basis: "BUSINESS_REGISTRATION" | "OUTLET_OPERATION";
  entityType: "MAIN_AGENT" | "SUB_AGENT";
  legalRelationship: "BRANCH_OF_MAIN_AGENT" | "SEPARATELY_REGISTERED_SUB_AGENT" | null;
  noDocumentsRequired: boolean;
  items: ImportRequirementItem[];
};

export type AgentImportPayload = {
  code: string;
  businessName: string;
  legalName: string | null;
  tradingName: string | null;
  outletName: string | null;
  legalRelationship: "BRANCH_OF_MAIN_AGENT" | "SEPARATELY_REGISTERED_SUB_AGENT" | null;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  locality: string;
  region: string | null;
  postalCode: string | null;
  countryCode: string;
  registrations: Array<{
    registrationType: string;
    issuingAuthority: string;
    identifier: string;
    issuedOn: string | null;
    expiresOn: string | null;
    jurisdictionCountry: string;
    jurisdictionRegion: string | null;
  }>;
};

export type AgentImportRowStatus = "ready" | "warning" | "blocked" | "skipped" | "imported";

export type AgentImportPreviewRow = {
  excelRow: number;
  sheet: "Agents" | "Registrations";
  code: string;
  businessName: string;
  status: AgentImportRowStatus;
  issues: string[];
  agentId?: string;
};

export type ClassifiedImportRow = AgentImportPreviewRow & {
  payload: AgentImportPayload | null;
};

export type AgentImportTotals = {
  ready: number;
  warning: number;
  blocked: number;
  skipped: number;
};

export type AgentImportPreview = {
  batchId: string;
  destinationName: string;
  totals: AgentImportTotals;
  rows: AgentImportPreviewRow[];
};

export type AgentImportResult = {
  batchId: string;
  destinationName: string;
  imported: number;
  blocked: number;
  rows: AgentImportPreviewRow[];
};

export type ParsedCell = { kind: "text" | "number" | "date" | "empty"; text: string };

export type ParsedImportRow = {
  excelRow: number;
  cells: Record<string, ParsedCell>;
};

export type RequirementScope = {
  countryCode: string;
  region: string | null;
  entityType: "MAIN_AGENT" | "SUB_AGENT";
  legalRelationship: PublishedRequirementVersion["legalRelationship"];
};

export function onboardingBasis(
  entityType: RequirementScope["entityType"],
  legalRelationship: RequirementScope["legalRelationship"],
): PublishedRequirementVersion["basis"] {
  return entityType === "SUB_AGENT" && legalRelationship !== "SEPARATELY_REGISTERED_SUB_AGENT"
    ? "OUTLET_OPERATION"
    : "BUSINESS_REGISTRATION";
}

export function matchPublishedRequirement(
  versions: readonly PublishedRequirementVersion[],
  scope: RequirementScope,
): { publishedRegions: string[]; rule: PublishedRequirementVersion | null } {
  const basis = onboardingBasis(scope.entityType, scope.legalRelationship);
  const sameShape = versions.filter(
    (version) =>
      version.basis === basis &&
      version.entityType === scope.entityType &&
      (version.legalRelationship ?? null) === (scope.legalRelationship ?? null),
  );
  const countryRules = sameShape.filter((version) => version.countryCode === scope.countryCode);
  const defaults = sameShape.filter((version) => version.countryCode.trim().length === 0 && version.region === null);
  const publishedRegions = [...new Set(countryRules.flatMap((version) => (version.region ? [version.region] : [])))].sort((left, right) =>
    left.localeCompare(right),
  );
  const rank = (version: PublishedRequirementVersion): number => {
    if (version.countryCode === scope.countryCode && version.region !== null && version.region === scope.region) {
      return 0;
    }
    if (version.countryCode === scope.countryCode && version.region === null) {
      return 1;
    }
    return 2;
  };
  const matched = [...countryRules, ...defaults]
    .filter((version) => version.region === null || (scope.region !== null && version.region === scope.region))
    .sort((left, right) => {
      const leftRank = rank(left);
      const rightRank = rank(right);
      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }
      return right.versionNumber - left.versionNumber;
    });
  return { publishedRegions, rule: matched[0] ?? null };
}

export function readyToImport(totals: AgentImportTotals): number {
  return totals.ready + totals.warning;
}

export function classifyAgentImport(input: {
  kind: AgentTemplateKind;
  agents: readonly ParsedImportRow[];
  registrations: readonly ParsedImportRow[];
  existingCodes: readonly string[];
  parentIdentifiers: readonly string[];
  versions: readonly PublishedRequirementVersion[];
  skipped: number;
}): { rows: ClassifiedImportRow[]; totals: AgentImportTotals } {
  const definition = agentTemplateDefinition(input.kind);
  const entityType = input.kind === "main-agent" ? "MAIN_AGENT" : "SUB_AGENT";
  const existing = new Set(input.existingCodes);
  const parentIdentifiers = new Set(input.parentIdentifiers);
  const agentKeys = definition.agentColumns.map((column) => column.key);
  const registrationKeys = definition.registrationColumns.map((column) => column.key);
  const occupied = input.agents.filter((row) => !isEmptyRow(row, agentKeys));
  const codeCounts = new Map<string, number>();
  for (const row of occupied) {
    const code = displayText(row, "code");
    if (code.length > 0) {
      codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
    }
  }
  const registrationsByCode = new Map<string, ParsedImportRow[]>();
  const orphans: ClassifiedImportRow[] = [];
  for (const row of input.registrations) {
    if (isEmptyRow(row, registrationKeys)) {
      continue;
    }
    const code = displayText(row, "code");
    if (code.length === 0 || !codeCounts.has(code)) {
      orphans.push({
        excelRow: row.excelRow,
        sheet: "Registrations",
        code,
        businessName: "",
        status: "blocked",
        issues: [code.length === 0 ? "Enter the agent code for this registration." : "This registration does not match a code on the Agents sheet."],
        payload: null,
      });
      continue;
    }
    const group = registrationsByCode.get(code) ?? [];
    group.push(row);
    registrationsByCode.set(code, group);
  }

  const rows: ClassifiedImportRow[] = occupied.map((row) =>
    classifyAgent(row, {
      kind: input.kind,
      entityType,
      columns: definition.agentColumns,
      registrationColumns: definition.registrationColumns,
      repeated: (codeCounts.get(displayText(row, "code")) ?? 0) > 1,
      existing,
      parentIdentifiers,
      versions: input.versions,
      registrations: registrationsByCode.get(displayText(row, "code")) ?? [],
    }),
  );
  rows.push(...orphans);
  const totals = {
    ready: rows.filter((row) => row.status === "ready").length,
    warning: rows.filter((row) => row.status === "warning").length,
    blocked: rows.filter((row) => row.status === "blocked").length,
    skipped: input.skipped,
  };
  return { rows, totals };
}

function classifyAgent(
  row: ParsedImportRow,
  input: {
    kind: AgentTemplateKind;
    entityType: "MAIN_AGENT" | "SUB_AGENT";
    columns: TemplateColumn[];
    registrationColumns: TemplateColumn[];
    repeated: boolean;
    existing: Set<string>;
    parentIdentifiers: Set<string>;
    versions: readonly PublishedRequirementVersion[];
    registrations: readonly ParsedImportRow[];
  },
): ClassifiedImportRow {
  const issues: string[] = [];
  const warnings: string[] = [];
  const values = new Map<string, string>();
  for (const column of input.columns) {
    const read = readCell(row, column, issues, column.requirement === "required");
    if (read !== null) {
      values.set(column.key, read);
    }
  }
  const code = values.get("code") ?? displayText(row, "code");
  if (input.repeated && code.length > 0) {
    issues.push("This code is repeated in the workbook. Every row with this code is blocked.");
  }
  if (code.length > 0 && input.existing.has(code)) {
    issues.push("This code is already used. Import does not change an existing agent.");
  }
  const email = values.get("email") ?? "";
  if (email.length > 0 && !emailPattern.test(email)) {
    issues.push("Enter a valid business email.");
  }
  const country = (values.get("countryCode") ?? "").toUpperCase();
  if ((values.get("countryCode") ?? "").length > 0 && (!/^[A-Z]{2}$/.test(country) || !countryCodes.has(country))) {
    issues.push("Use an ISO two-letter country code from the Countries sheet.");
  }
  let relationship: AgentImportPayload["legalRelationship"] = null;
  if (input.kind === "sub-agent") {
    const raw = values.get("legalRelationship") ?? "";
    const choice = legalRelationshipChoices.find((item) => item.label === raw || item.value === raw);
    if (raw.length > 0 && !choice) {
      issues.push("Choose Branch of the main agent or Separately registered.");
    }
    relationship = choice?.value ?? null;
    const legalName = displayText(row, "legalName");
    if (relationship === "BRANCH_OF_MAIN_AGENT" && legalName.length > 0) {
      issues.push("Leave the legal name blank. A branch uses the main agent's legal identity.");
    }
    if (relationship === "SEPARATELY_REGISTERED_SUB_AGENT" && legalName.length === 0) {
      issues.push("Enter the legal name. A separately registered outlet needs its own legal name.");
    }
  }
  const countryValid = /^[A-Z]{2}$/.test(country) && countryCodes.has(country);
  const relationshipReady = input.kind === "main-agent" || relationship !== null;
  let rule: PublishedRequirementVersion | null = null;
  if (countryValid && relationshipReady && !issues.some((issue) => issue.startsWith("Use an ISO"))) {
    const matched = matchPublishedRequirement(input.versions, {
      countryCode: country,
      region: blank(values.get("region")),
      entityType: input.entityType,
      legalRelationship: relationship,
    });
    const region = values.get("region") ?? "";
    if (matched.publishedRegions.length > 0 && region.length === 0) {
      issues.push("Enter the region. A published rule for this country depends on a region.");
    } else if (matched.publishedRegions.length > 0 && !matched.publishedRegions.includes(region)) {
      issues.push("Use a region named on a published rule for this country.");
    }
    rule = matched.rule;
  }

  const registrations = collectRegistrations(input.registrations, input.registrationColumns, {
    country,
    region: blank(values.get("region")),
    relationship,
    rule,
    parentIdentifiers: input.parentIdentifiers,
    issues,
  });

  if (countryValid && relationshipReady && !rule && issues.length === 0) {
    warnings.push("No published onboarding requirement matches this country. Complete onboarding after a requirement is published.");
  }
  if (rule && issues.length === 0) {
    const present = new Set(registrations.map((registration) => registration.registrationType));
    for (const item of rule.items) {
      if (item.requirement !== "REQUIRED") {
        continue;
      }
      if (item.kind === "REGISTRATION" && !present.has(item.code)) {
        warnings.push(`${item.code} is required before activation. The draft can be created with this checklist item open.`);
      }
      if (item.kind === "DOCUMENT" && !rule.noDocumentsRequired) {
        warnings.push(`Upload ${item.code} during onboarding before activation. Import does not accept evidence files.`);
      }
    }
  }

  const businessName = input.kind === "main-agent" ? values.get("legalName") ?? "" : values.get("outletName") ?? "";
  if (issues.length > 0) {
    return { excelRow: row.excelRow, sheet: "Agents", code, businessName, status: "blocked", issues, payload: null };
  }
  const payload: AgentImportPayload = {
    code,
    businessName,
    legalName: relationship === "BRANCH_OF_MAIN_AGENT" ? null : blank(values.get("legalName")),
    tradingName: blank(values.get("tradingName")),
    outletName: blank(values.get("outletName")),
    legalRelationship: relationship,
    email: email.toLowerCase(),
    phone: values.get("phone") ?? "",
    addressLine1: values.get("addressLine1") ?? "",
    addressLine2: blank(values.get("addressLine2")),
    locality: values.get("locality") ?? "",
    region: blank(values.get("region")),
    postalCode: blank(values.get("postalCode")),
    countryCode: country,
    registrations,
  };
  if (warnings.length > 0) {
    return { excelRow: row.excelRow, sheet: "Agents", code, businessName, status: "warning", issues: warnings, payload };
  }
  return { excelRow: row.excelRow, sheet: "Agents", code, businessName, status: "ready", issues: [], payload };
}

function collectRegistrations(
  rows: readonly ParsedImportRow[],
  columns: TemplateColumn[],
  input: {
    country: string;
    region: string | null;
    relationship: AgentImportPayload["legalRelationship"];
    rule: PublishedRequirementVersion | null;
    parentIdentifiers: Set<string>;
    issues: string[];
  },
): AgentImportPayload["registrations"] {
  const saved: AgentImportPayload["registrations"] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const values = new Map<string, string>();
    let rowFailed = false;
    for (const column of columns) {
      if (column.key === "code" || column.format === "date") {
        continue;
      }
      const read = readCell(row, column, input.issues, column.requirement === "required", `Registration row ${row.excelRow}: `);
      if (read === null) {
        rowFailed = true;
        continue;
      }
      values.set(column.key, read);
    }
    const registrationType = values.get("registrationType") ?? "";
    if (registrationType.length > 0 && !registrationTypePattern.test(registrationType)) {
      input.issues.push(`Registration row ${row.excelRow}: use the published registration type code, such as BUSINESS_REGISTRATION.`);
      rowFailed = true;
    }
    if (registrationType.length > 0 && seen.has(registrationType)) {
      input.issues.push(`Registration row ${row.excelRow}: this registration type is repeated for the same agent.`);
      rowFailed = true;
    }
    if (registrationType.length > 0) {
      seen.add(registrationType);
    }
    const issuedOn = optionalDate(row, "issuedOn", input.issues, row.excelRow);
    const expiresOn = optionalDate(row, "expiresOn", input.issues, row.excelRow);
    if (issuedOn === undefined || expiresOn === undefined) {
      rowFailed = true;
    }
    if (issuedOn && expiresOn && expiresOn < issuedOn) {
      input.issues.push(`Registration row ${row.excelRow}: the expiry date cannot be earlier than the issued date.`);
      rowFailed = true;
    }
    const jurisdiction = (values.get("jurisdictionCountry") ?? "").toUpperCase();
    if (jurisdiction.length > 0 && jurisdiction !== input.country) {
      input.issues.push(`Registration row ${row.excelRow}: the jurisdiction country must match the agent country.`);
      rowFailed = true;
    }
    const jurisdictionRegion = blank(values.get("jurisdictionRegion"));
    if (jurisdictionRegion && input.region && jurisdictionRegion !== input.region) {
      input.issues.push(`Registration row ${row.excelRow}: the jurisdiction region must match the agent region.`);
      rowFailed = true;
    }
    const identifier = values.get("identifier") ?? "";
    if (
      input.relationship === "BRANCH_OF_MAIN_AGENT" &&
      identifier.length > 0 &&
      input.parentIdentifiers.has(identifier)
    ) {
      input.issues.push(`Registration row ${row.excelRow}: a branch cannot reuse the main agent's registration identifier.`);
      rowFailed = true;
    }
    if (input.rule && registrationType.length > 0) {
      const item = input.rule.items.find((entry) => entry.kind === "REGISTRATION" && entry.code === registrationType);
      if (!item || item.requirement === "NOT_APPLICABLE") {
        input.issues.push(`Registration row ${row.excelRow}: this registration type does not apply to the published requirement for this country.`);
        rowFailed = true;
      }
    }
    if (!input.rule && registrationType.length > 0) {
      input.issues.push(`Registration row ${row.excelRow}: this registration cannot be checked because no published requirement matches this country.`);
      rowFailed = true;
    }
    if (rowFailed || registrationType.length === 0 || identifier.length === 0) {
      continue;
    }
    saved.push({
      registrationType,
      issuingAuthority: values.get("issuingAuthority") ?? "",
      identifier,
      issuedOn: issuedOn ?? null,
      expiresOn: expiresOn ?? null,
      jurisdictionCountry: jurisdiction.length > 0 ? jurisdiction : input.country,
      jurisdictionRegion,
    });
  }
  return saved;
}

function optionalDate(
  row: ParsedImportRow,
  key: string,
  issues: string[],
  excelRow: number,
): string | null | undefined {
  const current = row.cells[key] ?? { kind: "empty", text: "" };
  if (current.kind === "number") {
    issues.push(`Registration row ${excelRow}: enter the date as YYYY-MM-DD text.`);
    return undefined;
  }
  if (current.kind === "date") {
    return current.text;
  }
  const text = current.text.trim();
  if (text.length === 0) {
    return null;
  }
  if (!datePattern.test(text) || !realDate(text)) {
    issues.push(`Registration row ${excelRow}: use YYYY-MM-DD.`);
    return undefined;
  }
  return text;
}

function readCell(
  row: ParsedImportRow,
  column: TemplateColumn,
  issues: string[],
  required: boolean,
  prefix = "",
): string | null {
  const current = row.cells[column.key] ?? { kind: "empty" as const, text: "" };
  if (current.kind === "number" || (current.kind === "date" && column.format !== "date")) {
    issues.push(`${prefix}${column.header} must be stored as text so leading zeros are kept.`);
    return null;
  }
  const text = current.kind === "date" ? current.text : current.text.trim();
  if (text.length === 0) {
    if (required) {
      issues.push(`${prefix}Enter the ${column.header.toLowerCase()}.`);
    }
    return "";
  }
  if (controlCharacters.test(text)) {
    issues.push(`${prefix}Remove hidden characters from ${column.header.toLowerCase()}.`);
    return null;
  }
  if ([...text].length > column.maxLength) {
    issues.push(`${prefix}${column.header} must be ${column.maxLength} characters or fewer.`);
    return null;
  }
  return column.format === "email" ? text : text;
}

function displayText(row: ParsedImportRow, key: string): string {
  const current = row.cells[key];
  if (!current || current.kind === "empty") {
    return "";
  }
  return current.text.trim();
}

function isEmptyRow(row: ParsedImportRow, keys: string[]): boolean {
  return keys.every((key) => {
    const current = row.cells[key];
    return !current || current.kind === "empty" || (current.kind === "text" && current.text.trim().length === 0);
  });
}

function blank(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function realDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function importAuditMetadata(batchId: string, kind: AgentTemplateKind, createdCount: number): {
  batchId: string;
  kind: AgentTemplateKind;
  createdCount: number;
} {
  return { batchId, kind, createdCount };
}
