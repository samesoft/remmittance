export const agentTemplateVersion = 1;

export const agentTemplateKinds = ["main-agent", "sub-agent"] as const;

export type AgentTemplateKind = (typeof agentTemplateKinds)[number];

export type TemplateSheet = "Agents" | "Registrations";

export type TemplateColumnFormat = "text" | "country" | "relationship" | "email" | "date";

export type TemplateRequirement = "required" | "optional" | "required-when-separately-registered";

export type TemplateColumn = {
  key: string;
  header: string;
  sheet: TemplateSheet;
  format: TemplateColumnFormat;
  requirement: TemplateRequirement;
  maxLength: number;
  note: string;
};

export type TemplateChoice = {
  value: "BRANCH_OF_MAIN_AGENT" | "SEPARATELY_REGISTERED_SUB_AGENT";
  label: string;
};

export const legalRelationshipChoices = [
  { value: "BRANCH_OF_MAIN_AGENT", label: "Branch of the main agent" },
  { value: "SEPARATELY_REGISTERED_SUB_AGENT", label: "Separately registered" },
] as const satisfies readonly TemplateChoice[];

export const registrationTypePattern = /^[A-Z][A-Z0-9_]{1,40}$/;

export const registrationTypeFormat = {
  pattern: "^[A-Z][A-Z0-9_]{1,40}$",
  description: "An uppercase letter, then letters, digits, or underscores. Two to 41 characters.",
  exampleCode: "BUSINESS_REGISTRATION",
};

const registeredAddress = "Registered office address. This is not a customer's country of residence.";

const mainAgentColumns: TemplateColumn[] = [
  { key: "code", header: "Agent code", sheet: "Agents", format: "text", requirement: "required", maxLength: 64, note: "Unique on the platform. Stored as text so leading zeros are kept." },
  { key: "legalName", header: "Legal name", sheet: "Agents", format: "text", requirement: "required", maxLength: 200, note: "The legal name of the main agent." },
  { key: "tradingName", header: "Trading name", sheet: "Agents", format: "text", requirement: "optional", maxLength: 200, note: "Leave blank when the agent trades under its legal name." },
  { key: "countryCode", header: "Registration country", sheet: "Agents", format: "country", requirement: "required", maxLength: 2, note: "ISO two-letter code of the registered office. There is no separate operating-country field." },
  { key: "addressLine1", header: "Address line 1", sheet: "Agents", format: "text", requirement: "required", maxLength: 200, note: registeredAddress },
  { key: "addressLine2", header: "Address line 2", sheet: "Agents", format: "text", requirement: "optional", maxLength: 200, note: registeredAddress },
  { key: "locality", header: "Locality", sheet: "Agents", format: "text", requirement: "required", maxLength: 120, note: registeredAddress },
  { key: "region", header: "Region", sheet: "Agents", format: "text", requirement: "optional", maxLength: 120, note: "Required only when a published rule for the registration country depends on a region." },
  { key: "postalCode", header: "Postal code", sheet: "Agents", format: "text", requirement: "optional", maxLength: 32, note: "Stored as text so leading zeros are kept." },
  { key: "email", header: "Business email", sheet: "Agents", format: "email", requirement: "required", maxLength: 200, note: "The agent's business email." },
  { key: "phone", header: "Phone", sheet: "Agents", format: "text", requirement: "required", maxLength: 32, note: "Stored as text. A leading + is kept." },
];

const subAgentColumns: TemplateColumn[] = [
  { key: "code", header: "Branch code", sheet: "Agents", format: "text", requirement: "required", maxLength: 64, note: "Unique for this main agent. Stored as text so 0012 stays 0012." },
  { key: "outletName", header: "Outlet name", sheet: "Agents", format: "text", requirement: "required", maxLength: 160, note: "The branch name. The parent main agent is the signed-in workspace." },
  { key: "legalRelationship", header: "Legal relationship", sheet: "Agents", format: "relationship", requirement: "required", maxLength: 80, note: "Branch of the main agent, or separately registered." },
  { key: "countryCode", header: "Operating country", sheet: "Agents", format: "country", requirement: "required", maxLength: 2, note: "ISO two-letter code of the outlet address." },
  { key: "addressLine1", header: "Address line 1", sheet: "Agents", format: "text", requirement: "required", maxLength: 200, note: "The outlet address." },
  { key: "addressLine2", header: "Address line 2", sheet: "Agents", format: "text", requirement: "optional", maxLength: 200, note: "The outlet address." },
  { key: "locality", header: "Locality", sheet: "Agents", format: "text", requirement: "required", maxLength: 120, note: "The outlet address." },
  { key: "region", header: "Region", sheet: "Agents", format: "text", requirement: "optional", maxLength: 80, note: "Required only when a published outlet rule for the country depends on a region." },
  { key: "postalCode", header: "Postal code", sheet: "Agents", format: "text", requirement: "optional", maxLength: 32, note: "Stored as text so leading zeros are kept." },
  { key: "email", header: "Business email", sheet: "Agents", format: "email", requirement: "required", maxLength: 200, note: "The outlet email." },
  { key: "phone", header: "Phone", sheet: "Agents", format: "text", requirement: "required", maxLength: 32, note: "Stored as text. A leading + is kept." },
  { key: "legalName", header: "Legal name", sheet: "Agents", format: "text", requirement: "required-when-separately-registered", maxLength: 160, note: "Required when the outlet is separately registered. Leave blank when it uses the parent legal identity." },
];

const registrationColumns = (codeHeader: string): TemplateColumn[] => [
  { key: "code", header: codeHeader, sheet: "Registrations", format: "text", requirement: "required", maxLength: 64, note: "Must match a code on the Agents sheet. One agent may have several registration rows." },
  { key: "registrationType", header: "Registration type", sheet: "Registrations", format: "text", requirement: "required", maxLength: 41, note: `${registrationTypeFormat.description} Use the code published for that country, such as ${registrationTypeFormat.exampleCode}. This is not one number for every country.` },
  { key: "issuingAuthority", header: "Issuing authority", sheet: "Registrations", format: "text", requirement: "required", maxLength: 160, note: "The authority that issued this registration." },
  { key: "identifier", header: "Identifier", sheet: "Registrations", format: "text", requirement: "required", maxLength: 80, note: "Stored as text so leading zeros are kept." },
  { key: "issuedOn", header: "Issued on", sheet: "Registrations", format: "date", requirement: "optional", maxLength: 10, note: "YYYY-MM-DD, or blank." },
  { key: "expiresOn", header: "Expires on", sheet: "Registrations", format: "date", requirement: "optional", maxLength: 10, note: "YYYY-MM-DD, or blank." },
  { key: "jurisdictionCountry", header: "Jurisdiction country", sheet: "Registrations", format: "country", requirement: "optional", maxLength: 2, note: "ISO two-letter code. Blank uses the country on the Agents row." },
  { key: "jurisdictionRegion", header: "Jurisdiction region", sheet: "Registrations", format: "text", requirement: "optional", maxLength: 80, note: "Blank unless the registration is limited to a region." },
];

export type AgentTemplateDefinition = {
  kind: AgentTemplateKind;
  templateType: AgentTemplateKind;
  version: number;
  fileName: string;
  audience: string;
  importSheets: ["Agents", "Registrations"];
  ignoredSheets: ["Instructions", "Examples", "Countries", "Template"];
  agentColumns: TemplateColumn[];
  registrationColumns: TemplateColumn[];
  agentExamples: Array<Record<string, string>>;
  registrationExamples: Array<Record<string, string>>;
};

const mainAgentTemplate: AgentTemplateDefinition = {
  kind: "main-agent",
  templateType: "main-agent",
  version: agentTemplateVersion,
  fileName: "same-soft-main-agents-v1.xlsx",
  audience: "Platform administrators. A main-agent administrator cannot use this workbook.",
  importSheets: ["Agents", "Registrations"],
  ignoredSheets: ["Instructions", "Examples", "Countries", "Template"],
  agentColumns: mainAgentColumns,
  registrationColumns: registrationColumns("Agent code"),
  agentExamples: [
    {
      code: "NORTHWIND",
      legalName: "Northwind Exchange Limited",
      tradingName: "Northwind",
      countryCode: "KE",
      addressLine1: "1 Harbour Road",
      addressLine2: "",
      locality: "Nairobi",
      region: "",
      postalCode: "00100",
      email: "ops@northwind.example",
      phone: "+254700000001",
    },
  ],
  registrationExamples: [
    {
      code: "NORTHWIND",
      registrationType: "BUSINESS_REGISTRATION",
      issuingAuthority: "Fictional Registrar",
      identifier: "0012",
      issuedOn: "2020-01-15",
      expiresOn: "",
      jurisdictionCountry: "KE",
      jurisdictionRegion: "",
    },
  ],
};

const subAgentTemplate: AgentTemplateDefinition = {
  kind: "sub-agent",
  templateType: "sub-agent",
  version: agentTemplateVersion,
  fileName: "same-soft-sub-agents-v1.xlsx",
  audience: "Main-agent administrators for the workspace they have open. The parent main agent is that workspace, not a column.",
  importSheets: ["Agents", "Registrations"],
  ignoredSheets: ["Instructions", "Examples", "Countries", "Template"],
  agentColumns: subAgentColumns,
  registrationColumns: registrationColumns("Branch code"),
  agentExamples: [
    {
      code: "0012",
      outletName: "Harbor Desk",
      legalRelationship: "Branch of the main agent",
      countryCode: "KE",
      addressLine1: "12 Market Lane",
      addressLine2: "",
      locality: "Mombasa",
      region: "",
      postalCode: "0012",
      email: "desk@northwind.example",
      phone: "+254700000012",
      legalName: "",
    },
    {
      code: "HARBOR",
      outletName: "Harbor Correspondent",
      legalRelationship: "Separately registered",
      countryCode: "KE",
      addressLine1: "4 Port Avenue",
      addressLine2: "",
      locality: "Mombasa",
      region: "",
      postalCode: "80100",
      email: "legal@harbor.example",
      phone: "+254700000013",
      legalName: "Harbor Correspondent Services Ltd",
    },
  ],
  registrationExamples: [
    {
      code: "HARBOR",
      registrationType: "BUSINESS_REGISTRATION",
      issuingAuthority: "Fictional Registrar",
      identifier: "KE-DEMO-004",
      issuedOn: "2021-06-01",
      expiresOn: "",
      jurisdictionCountry: "KE",
      jurisdictionRegion: "",
    },
  ],
};

const templates: Record<AgentTemplateKind, AgentTemplateDefinition> = {
  "main-agent": mainAgentTemplate,
  "sub-agent": subAgentTemplate,
};

export function agentTemplateDefinition(kind: AgentTemplateKind): AgentTemplateDefinition {
  return templates[kind];
}

export function agentTemplateColumns(kind: AgentTemplateKind): TemplateColumn[] {
  const definition = agentTemplateDefinition(kind);
  return [...definition.agentColumns, ...definition.registrationColumns];
}

export function countryReferenceRows(locale = "en"): Array<{ code: string; name: string }> {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const rows: Array<{ code: string; name: string }> = [];
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      const name = names.of(code);
      if (name && name !== code) {
        rows.push({ code, name });
      }
    }
  }
  rows.sort((left, right) => left.name.localeCompare(right.name));
  return rows;
}

export function requirementLabel(requirement: TemplateRequirement): string {
  if (requirement === "required") {
    return "Required for a draft row";
  }
  if (requirement === "required-when-separately-registered") {
    return "Required for a draft row when the legal relationship is Separately registered";
  }
  return "Optional";
}

export function agentTemplateInstructions(kind: AgentTemplateKind): string[] {
  const definition = agentTemplateDefinition(kind);
  const lines = [
    `Template type: ${definition.templateType}`,
    `Template version: ${definition.version}`,
    `File name: ${definition.fileName}`,
    `Who can use it: ${definition.audience}`,
    "Import the Agents sheet and the Registrations sheet only. Instructions, Examples, Countries, and Template are never imported.",
    "The Agents sheet starts blank. Example rows live on the Examples sheet and are fictional.",
    "A workbook with the wrong template type or version is rejected.",
    "Accepted country format: ISO 3166-1 alpha-2 codes from the Countries sheet, such as KE.",
    "Accepted date format: YYYY-MM-DD.",
    "Agent codes, branch codes, postal codes, phone numbers, and registration identifiers are text. Leading zeros and a leading + are preserved.",
    `Registration type format: ${registrationTypeFormat.description}`,
    `Registration types come from the requirement published for that country, entity, and legal relationship. ${registrationTypeFormat.exampleCode} is one example code. A country may require none, one, or several registrations. Leave Registrations blank when none apply.`,
    "This workbook does not include document images, file addresses, passwords, balances, or credit limits.",
    kind === "main-agent"
      ? "A repeated agent code in this file, or a code that already exists, is rejected. The existing main agent is not replaced, and no second balance is created."
      : "A repeated branch code in this file, or a code already used by a branch of this main agent, is rejected. The same code may exist under a different main agent. A sub-agent registration that copies the parent identifier is rejected. No branch cap or balance is created.",
    "Agents columns:",
    ...definition.agentColumns.map((column) => `${column.header}: ${requirementLabel(column.requirement)}. ${column.note}`),
    "Registrations columns. A row is optional until a published country rule requires that registration:",
    ...definition.registrationColumns.map((column) => `${column.header}: ${requirementLabel(column.requirement)}. ${column.note}`),
  ];
  if (kind === "sub-agent") {
    lines.push("Legal relationship values: Branch of the main agent; Separately registered.");
  }
  return lines;
}

export function authorizeAgentTemplateDownload(
  kind: AgentTemplateKind,
  caller: {
    platformRoles: readonly string[];
    memberships: readonly { id: string; role: string }[];
  },
  membershipId?: string,
): "ok" | "forbidden" | "membership_required" {
  if (kind === "main-agent") {
    return caller.platformRoles.includes("PLATFORM_ADMIN") ? "ok" : "forbidden";
  }
  if (!membershipId) {
    return "membership_required";
  }
  const membership = caller.memberships.find((item) => item.id === membershipId);
  if (!membership || (membership.role !== "MAIN_ADMIN" && membership.role !== "MAIN_AGENT_ADMIN")) {
    return "forbidden";
  }
  return "ok";
}
