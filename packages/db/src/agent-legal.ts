import { Prisma, PrismaClient } from "./generated/prisma/client";

export type ChecklistRequirement = "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE";
export type LegalRelationship = "BRANCH_OF_MAIN_AGENT" | "SEPARATELY_REGISTERED_SUB_AGENT";
export type JurisdictionBasis = "BUSINESS_REGISTRATION" | "OUTLET_OPERATION";
export type AgentEntity = "MAIN_AGENT" | "SUB_AGENT";

export type AgentLegalResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "conflict"; reason: string }
  | { status: "invalid"; reason: string; message?: string };

export type RegistrationView = {
  id: string;
  registrationType: string;
  issuingAuthority: string;
  jurisdictionCountry: string;
  jurisdictionRegion: string | null;
  identifier: string;
  issuedOn: string | null;
  expiresOn: string | null;
  verificationStatus: string;
  documents: Array<{ id: string; documentCode: string; fileName: string }>;
};

export type LegalProfile = {
  kind: AgentEntity;
  id: string;
  mainAgentId: string;
  legalSetupStatus: "SETUP_REQUIRED" | "COMPLETE";
  legalName: string | null;
  tradingName: string | null;
  outletName: string | null;
  legalRelationship: LegalRelationship | null;
  parentLegalName: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  registrations: RegistrationView[];
};

export type ChecklistItem = {
  kind: "REGISTRATION" | "DOCUMENT";
  code: string;
  requirement: ChecklistRequirement;
};

export type ChecklistPreview = {
  outcome: "configuration_needed" | "ready";
  versionId: string | null;
  noDocumentsRequired: boolean;
  items: ChecklistItem[];
};

export type RequirementView = {
  id: string;
  versionNumber: number;
  title: string;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  jurisdictionCountry: string | null;
  jurisdictionRegion: string | null;
  jurisdictionBasis: JurisdictionBasis;
  entityType: AgentEntity;
  legalRelationship: LegalRelationship | null;
  noDocumentsRequired: boolean;
  demonstration: boolean;
  createdById: string;
  publishedById: string | null;
  preview: ChecklistPreview;
};

export type AgentLegalRepository = {
  readMainProfile(mainAgentId: string): Promise<LegalProfile | null>;
  saveMainProfile(actorUserId: string, mainAgentId: string, input: MainProfileInput): Promise<AgentLegalResult<LegalProfile>>;
  readSubProfile(subAgentId: string): Promise<LegalProfile | null>;
  saveSubProfile(actorUserId: string, subAgentId: string, input: SubProfileInput): Promise<AgentLegalResult<LegalProfile>>;
  registrationContext(registrationId: string): Promise<{ mainAgentId: string; subAgentId: string | null } | null>;
  recordRegistration(actorUserId: string, input: RegistrationInput): Promise<AgentLegalResult<RegistrationView>>;
  linkDocument(actorUserId: string, input: DocumentInput): Promise<AgentLegalResult<RegistrationView>>;
  listRequirements(): Promise<RequirementView[]>;
  createRequirement(actorUserId: string, input: RequirementInput): Promise<AgentLegalResult<RequirementView>>;
  readRequirement(versionId: string): Promise<RequirementView | null>;
  publishRequirement(actorUserId: string, versionId: string): Promise<AgentLegalResult<RequirementView>>;
  effectiveChecklist(scope: RequirementScope): Promise<ChecklistPreview>;
};

export type MainProfileInput = {
  legalName: string;
  tradingName?: string | null;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string | null;
  locality: string;
  region?: string | null;
  postalCode?: string | null;
  countryCode: string;
};

export type SubProfileInput = {
  outletName: string;
  legalRelationship: LegalRelationship;
  legalName?: string | null;
  email?: string | null;
  phone?: string | null;
  addressLine1: string;
  addressLine2?: string | null;
  locality: string;
  region?: string | null;
  postalCode?: string | null;
  countryCode: string;
};

export type RegistrationInput = {
  mainAgentId: string;
  subAgentId?: string | null;
  registrationType: string;
  issuingAuthority: string;
  jurisdictionCountry: string;
  jurisdictionRegion?: string | null;
  identifier: string;
  issuedOn?: string | null;
  expiresOn?: string | null;
};

export type DocumentInput = {
  registrationId: string;
  documentCode: string;
  fileName: string;
};

export type RequirementScope = {
  jurisdictionCountry: string;
  jurisdictionRegion?: string | null;
  jurisdictionBasis: JurisdictionBasis;
  entityType: AgentEntity;
  legalRelationship?: LegalRelationship | null;
};

export type RequirementInput = Omit<RequirementScope, "jurisdictionCountry"> & {
  title: string;
  jurisdictionCountry?: string | null;
  noDocumentsRequired: boolean;
  expiryRestriction?: "NONE" | "BLOCK_NEW_TRANSFERS";
  demonstration: boolean;
  items: ChecklistItem[];
};

type VersionRow = {
  id: string;
  version_number: number;
  title: string;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  jurisdiction_country: string | null;
  jurisdiction_region: string | null;
  jurisdiction_basis: JurisdictionBasis;
  entity_type: AgentEntity;
  legal_relationship: LegalRelationship | null;
  no_documents_required: boolean;
  demonstration: boolean;
  created_by: string;
  published_by: string | null;
};

const codePattern = /^[A-Z][A-Z0-9_]{1,40}$/;

function blank(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length === 0 ? null : trimmed;
}

function isoCountry(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

async function mainCountryForSub(prisma: PrismaClient, subAgentId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ country_code: string | null }>>(Prisma.sql`
    SELECT btrim(parent.country_code) AS country_code
    FROM app.sub_agents branch
    JOIN app.main_agents parent ON parent.id = branch.main_agent_id
    WHERE branch.id = ${subAgentId}::uuid
  `);
  return isoCountry(rows[0]?.country_code);
}

function failure(error: unknown): AgentLegalResult<never> | null {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("duplicates the parent identifier")) {
    return { status: "conflict", reason: "parent_registration_duplicated" };
  }
  if (message.includes("legal relationship is not set")) {
    return { status: "invalid", reason: "relationship_required" };
  }
  if (message.includes("agent_requirement_one_draft")) {
    return { status: "conflict", reason: "draft_exists" };
  }
  return null;
}

function previewFrom(versionId: string | null, noDocumentsRequired: boolean, items: ChecklistItem[]): ChecklistPreview {
  if (!versionId) {
    return { outcome: "configuration_needed", versionId: null, noDocumentsRequired: false, items: [] };
  }
  return { outcome: "ready", versionId, noDocumentsRequired, items };
}

export function createAgentLegal(prisma: PrismaClient): AgentLegalRepository {
  async function registrations(mainAgentId: string, subAgentId: string | null): Promise<RegistrationView[]> {
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      registration_type: string;
      issuing_authority: string;
      jurisdiction_country: string;
      jurisdiction_region: string | null;
      identifier: string;
      issued_on: Date | null;
      expires_on: Date | null;
      verification_status: string;
    }>>(Prisma.sql`
      SELECT id, registration_type, issuing_authority, jurisdiction_country, jurisdiction_region,
             identifier, issued_on, expires_on, verification_status
      FROM app.organization_registrations
      WHERE main_agent_id = ${mainAgentId}::uuid
        AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
      ORDER BY created_at
    `);
    const documents = await prisma.$queryRaw<Array<{
      id: string;
      registration_id: string;
      document_code: string;
      file_name: string;
    }>>(Prisma.sql`
      SELECT id, registration_id, document_code, file_name
      FROM app.organization_registration_documents
      WHERE main_agent_id = ${mainAgentId}::uuid
    `);
    return rows.map((row) => ({
      id: row.id,
      registrationType: row.registration_type,
      issuingAuthority: row.issuing_authority,
      jurisdictionCountry: row.jurisdiction_country,
      jurisdictionRegion: row.jurisdiction_region,
      identifier: row.identifier,
      issuedOn: row.issued_on ? row.issued_on.toISOString().slice(0, 10) : null,
      expiresOn: row.expires_on ? row.expires_on.toISOString().slice(0, 10) : null,
      verificationStatus: row.verification_status,
      documents: documents
        .filter((document) => document.registration_id === row.id)
        .map((document) => ({ id: document.id, documentCode: document.document_code, fileName: document.file_name })),
    }));
  }

  async function mainProfile(mainAgentId: string): Promise<LegalProfile | null> {
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      legal_setup_status: "SETUP_REQUIRED" | "COMPLETE";
      legal_name: string | null;
      trading_name: string | null;
      email: string | null;
      phone: string | null;
      address_line1: string | null;
      address_line2: string | null;
      locality: string | null;
      region: string | null;
      postal_code: string | null;
      country_code: string | null;
    }>>(Prisma.sql`
      SELECT id, legal_setup_status, legal_name, trading_name, email, phone,
             address_line1, address_line2, locality, region, postal_code, country_code
      FROM app.main_agents WHERE id = ${mainAgentId}::uuid
    `);
    const row = rows[0];
    if (!row) {
      return null;
    }
    return {
      kind: "MAIN_AGENT",
      id: row.id,
      mainAgentId: row.id,
      legalSetupStatus: row.legal_setup_status,
      legalName: row.legal_name,
      tradingName: row.trading_name,
      outletName: null,
      legalRelationship: null,
      parentLegalName: null,
      email: row.email,
      phone: row.phone,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      locality: row.locality,
      region: row.region,
      postalCode: row.postal_code,
      countryCode: row.country_code,
      registrations: await registrations(row.id, null),
    };
  }

  async function subProfile(subAgentId: string): Promise<LegalProfile | null> {
    const rows = await prisma.$queryRaw<Array<{
      id: string;
      main_agent_id: string;
      name: string;
      legal_setup_status: "SETUP_REQUIRED" | "COMPLETE";
      legal_name: string | null;
      legal_relationship: LegalRelationship | null;
      parent_legal_name: string | null;
      email: string | null;
      phone: string | null;
      address_line1: string | null;
      address_line2: string | null;
      locality: string | null;
      region: string | null;
      postal_code: string | null;
      country_code: string | null;
      parent_country_code: string | null;
    }>>(Prisma.sql`
      SELECT branch.id, branch.main_agent_id, branch.name, branch.legal_setup_status, branch.legal_name,
             branch.legal_relationship, parent.legal_name AS parent_legal_name, branch.email, branch.phone,
             branch.address_line1, branch.address_line2, branch.locality, branch.region, branch.postal_code,
             branch.country_code, btrim(parent.country_code) AS parent_country_code
      FROM app.sub_agents branch
      JOIN app.main_agents parent ON parent.id = branch.main_agent_id
      WHERE branch.id = ${subAgentId}::uuid
    `);
    const row = rows[0];
    if (!row) {
      return null;
    }
    return {
      kind: "SUB_AGENT",
      id: row.id,
      mainAgentId: row.main_agent_id,
      legalSetupStatus: row.legal_setup_status,
      legalName: row.legal_relationship === "BRANCH_OF_MAIN_AGENT" ? null : row.legal_name,
      tradingName: null,
      outletName: row.name,
      legalRelationship: row.legal_relationship,
      parentLegalName: row.legal_relationship === "BRANCH_OF_MAIN_AGENT" ? row.parent_legal_name : null,
      email: row.email,
      phone: row.phone,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      locality: row.locality,
      region: row.region,
      postalCode: row.postal_code,
      countryCode: isoCountry(row.parent_country_code) ?? row.country_code,
      registrations: await registrations(row.main_agent_id, row.id),
    };
  }

  async function itemsFor(versionId: string): Promise<ChecklistItem[]> {
    const rows = await prisma.$queryRaw<ChecklistItem[]>(Prisma.sql`
      SELECT item_kind AS kind, item_code AS code, requirement
      FROM app.agent_requirement_items
      WHERE version_id = ${versionId}::uuid
      ORDER BY item_kind, item_code
    `);
    return rows;
  }

  async function viewFor(row: VersionRow): Promise<RequirementView> {
    const items = await itemsFor(row.id);
    return {
      id: row.id,
      versionNumber: row.version_number,
      title: row.title,
      status: row.status,
      jurisdictionCountry: isoCountry(row.jurisdiction_country),
      jurisdictionRegion: row.jurisdiction_region,
      jurisdictionBasis: row.jurisdiction_basis,
      entityType: row.entity_type,
      legalRelationship: row.legal_relationship,
      noDocumentsRequired: row.no_documents_required,
      demonstration: row.demonstration,
      createdById: row.created_by,
      publishedById: row.published_by,
      preview: previewFrom(row.id, row.no_documents_required, items),
    };
  }

  function scopeFor(owner: LegalProfile): RequirementScope {
    const separatelyRegistered = owner.legalRelationship === "SEPARATELY_REGISTERED_SUB_AGENT";
    return {
      jurisdictionCountry: owner.countryCode ?? "",
      jurisdictionRegion: owner.region,
      jurisdictionBasis: owner.kind === "SUB_AGENT" && !separatelyRegistered ? "OUTLET_OPERATION" : "BUSINESS_REGISTRATION",
      entityType: owner.kind,
      legalRelationship: owner.legalRelationship,
    };
  }

  async function publishedScope(scope: RequirementScope): Promise<VersionRow | undefined> {
    const region = blank(scope.jurisdictionRegion);
    const relationship = scope.entityType === "MAIN_AGENT" ? null : scope.legalRelationship ?? null;
    const rows = await prisma.$queryRaw<VersionRow[]>(Prisma.sql`
      SELECT id, version_number, title, status, jurisdiction_country, jurisdiction_region,
             jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
             demonstration, created_by, published_by
      FROM app.agent_requirement_versions
      WHERE status = 'PUBLISHED'
        AND jurisdiction_basis = ${scope.jurisdictionBasis}
        AND entity_type = ${scope.entityType}
        AND legal_relationship IS NOT DISTINCT FROM ${relationship}::text
        AND (
          (
            btrim(jurisdiction_country) = ${scope.jurisdictionCountry}
            AND (jurisdiction_region IS NULL OR jurisdiction_region = ${region}::text)
          )
          OR (jurisdiction_country IS NULL AND jurisdiction_region IS NULL)
        )
      ORDER BY CASE
                 WHEN btrim(jurisdiction_country) = ${scope.jurisdictionCountry}
                  AND jurisdiction_region IS NOT DISTINCT FROM ${region}::text
                  AND ${region}::text IS NOT NULL THEN 0
                 WHEN btrim(jurisdiction_country) = ${scope.jurisdictionCountry}
                  AND jurisdiction_region IS NULL THEN 1
                 ELSE 2
               END,
               version_number DESC
      LIMIT 1
    `);
    return rows[0];
  }

  return {
    readMainProfile: mainProfile,
    readSubProfile: subProfile,

    async saveMainProfile(actorUserId, mainAgentId, input) {
      let rows: Array<{ id: string }>;
      try {
      rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE app.main_agents
        SET legal_name = ${input.legalName},
            trading_name = ${blank(input.tradingName)},
            email = ${input.email},
            phone = ${input.phone},
            address_line1 = ${input.addressLine1},
            address_line2 = ${blank(input.addressLine2)},
            locality = ${input.locality},
            region = ${blank(input.region)},
            postal_code = ${blank(input.postalCode)},
            country_code = ${input.countryCode},
            updated_by = ${actorUserId}::uuid,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${mainAgentId}::uuid
        RETURNING id
      `);
      } catch {
        return { status: "invalid", reason: "invalid_profile" };
      }
      if (!rows[0]) {
        return { status: "not_found" };
      }
      const profile = await mainProfile(mainAgentId);
      return profile ? { status: "ok", value: profile } : { status: "not_found" };
    },

    async saveSubProfile(actorUserId, subAgentId, input) {
      const inherited = await mainCountryForSub(prisma, subAgentId);
      const country = inherited ?? input.countryCode;
      let rows: Array<{ id: string }>;
      try {
      rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE app.sub_agents
        SET name = ${input.outletName},
            legal_relationship = ${input.legalRelationship},
            legal_name = ${input.legalRelationship === "SEPARATELY_REGISTERED_SUB_AGENT" ? blank(input.legalName) : null},
            email = ${blank(input.email)},
            phone = ${blank(input.phone)},
            address_line1 = ${input.addressLine1},
            address_line2 = ${blank(input.addressLine2)},
            locality = ${input.locality},
            region = ${blank(input.region)},
            postal_code = ${blank(input.postalCode)},
            country_code = ${country},
            updated_by = ${actorUserId}::uuid,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${subAgentId}::uuid
        RETURNING id
      `);
      } catch {
        return { status: "invalid", reason: "invalid_profile" };
      }
      if (!rows[0]) {
        return { status: "not_found" };
      }
      const profile = await subProfile(subAgentId);
      return profile ? { status: "ok", value: profile } : { status: "not_found" };
    },

    async registrationContext(registrationId) {
      const rows = await prisma.$queryRaw<Array<{ main_agent_id: string; sub_agent_id: string | null }>>(Prisma.sql`
        SELECT main_agent_id, sub_agent_id
        FROM app.organization_registrations
        WHERE id = ${registrationId}::uuid
      `);
      const row = rows[0];
      return row ? { mainAgentId: row.main_agent_id, subAgentId: row.sub_agent_id } : null;
    },

    async recordRegistration(actorUserId, input) {
      const owner = input.subAgentId ? await subProfile(input.subAgentId) : await mainProfile(input.mainAgentId);
      if (!owner || owner.mainAgentId !== input.mainAgentId) {
        return { status: "not_found" };
      }
      const scope = scopeFor(owner);
      if (!scope.jurisdictionCountry || (scope.entityType === "SUB_AGENT" && !scope.legalRelationship)) {
        return { status: "invalid", reason: "setup_required" };
      }
      const rule = await publishedScope(scope);
      if (!rule) {
        return { status: "invalid", reason: "configuration_needed" };
      }
      const items = await itemsFor(rule.id);
      const item = items.find((entry) => entry.kind === "REGISTRATION" && entry.code === input.registrationType);
      if (!item || item.requirement === "NOT_APPLICABLE") {
        return { status: "invalid", reason: item ? "not_applicable" : "configuration_needed" };
      }
      const recordRegion = blank(input.jurisdictionRegion);
      if (
        input.jurisdictionCountry !== scope.jurisdictionCountry
        || (recordRegion !== null && scope.jurisdictionRegion !== null && recordRegion !== scope.jurisdictionRegion)
      ) {
        return { status: "invalid", reason: "jurisdiction_mismatch" };
      }
      try {
        const inserted = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          INSERT INTO app.organization_registrations (
            main_agent_id, sub_agent_id, registration_type, issuing_authority, jurisdiction_country,
            jurisdiction_region, identifier, issued_on, expires_on, created_by
          ) VALUES (
            ${input.mainAgentId}::uuid,
            ${input.subAgentId ?? null}::uuid,
            ${input.registrationType},
            ${input.issuingAuthority},
            ${input.jurisdictionCountry},
            ${blank(input.jurisdictionRegion)},
            ${input.identifier},
            ${blank(input.issuedOn)}::date,
            ${blank(input.expiresOn)}::date,
            ${actorUserId}::uuid
          )
          RETURNING id
        `);
        const profile = input.subAgentId ? await subProfile(input.subAgentId) : await mainProfile(input.mainAgentId);
        const registration = profile?.registrations.find((entry) => entry.id === inserted[0]?.id);
        return registration ? { status: "ok", value: registration } : { status: "not_found" };
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_registration" };
      }
    },

    async linkDocument(actorUserId, input) {
      if (!codePattern.test(input.documentCode)) {
        return { status: "invalid", reason: "invalid_document" };
      }
      const rows = await prisma.$queryRaw<Array<{ id: string; main_agent_id: string; sub_agent_id: string | null }>>(Prisma.sql`
        SELECT id, main_agent_id, sub_agent_id
        FROM app.organization_registrations
        WHERE id = ${input.registrationId}::uuid
      `);
      const registration = rows[0];
      if (!registration) {
        return { status: "not_found" };
      }
      const owner = registration.sub_agent_id
        ? await subProfile(registration.sub_agent_id)
        : await mainProfile(registration.main_agent_id);
      if (!owner) {
        return { status: "not_found" };
      }
      const scope = scopeFor(owner);
      const rule = await publishedScope(scope);
      if (!rule) {
        return { status: "invalid", reason: "configuration_needed" };
      }
      const items = await itemsFor(rule.id);
      const item = items.find((entry) => entry.kind === "DOCUMENT" && entry.code === input.documentCode);
      if (item?.requirement === "NOT_APPLICABLE") {
        return { status: "invalid", reason: "not_applicable" };
      }
      if (!item && !rule.no_documents_required) {
        return { status: "invalid", reason: "configuration_needed" };
      }
      await prisma.$executeRaw(Prisma.sql`
        INSERT INTO app.organization_registration_documents (
          registration_id, main_agent_id, document_code, file_name, created_by
        ) VALUES (
          ${registration.id}::uuid,
          ${registration.main_agent_id}::uuid,
          ${input.documentCode},
          ${input.fileName},
          ${actorUserId}::uuid
        )
      `);
      const profile = registration.sub_agent_id
        ? await subProfile(registration.sub_agent_id)
        : await mainProfile(registration.main_agent_id);
      const saved = profile?.registrations.find((entry) => entry.id === registration.id);
      return saved ? { status: "ok", value: saved } : { status: "not_found" };
    },

    async listRequirements() {
      const rows = await prisma.$queryRaw<VersionRow[]>(Prisma.sql`
        SELECT id, version_number, title, status, jurisdiction_country, jurisdiction_region,
               jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
               demonstration, created_by, published_by
        FROM app.agent_requirement_versions
        ORDER BY jurisdiction_country, jurisdiction_region NULLS FIRST, version_number DESC
      `);
      return Promise.all(rows.map((row) => viewFor(row)));
    },

    async createRequirement(actorUserId, input) {
      const requiredDocument = input.items.some((item) => item.kind === "DOCUMENT" && item.requirement === "REQUIRED");
      if (input.noDocumentsRequired && requiredDocument) {
        return { status: "invalid", reason: "documents_marked_required" };
      }
      if (input.entityType === "MAIN_AGENT" && input.legalRelationship) {
        return { status: "invalid", reason: "main_agent_has_no_relationship" };
      }
      if (input.entityType === "SUB_AGENT" && !input.legalRelationship) {
        return { status: "invalid", reason: "relationship_required" };
      }
      const country = isoCountry(input.jurisdictionCountry);
      const region = country ? blank(input.jurisdictionRegion) : null;
      if (!country && blank(input.jurisdictionRegion)) {
        return { status: "invalid", reason: "default_has_no_region" };
      }
      const relationship = input.entityType === "MAIN_AGENT" ? null : input.legalRelationship ?? null;
      try {
        const created = await prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<VersionRow[]>(Prisma.sql`
            INSERT INTO app.agent_requirement_versions (
              version_number, title, jurisdiction_country, jurisdiction_region, jurisdiction_basis,
              entity_type, legal_relationship, no_documents_required, expiry_restriction, demonstration, created_by
            )
            SELECT COALESCE(MAX(version_number), 0) + 1,
                   ${input.title},
                   ${country},
                   ${region},
                   ${input.jurisdictionBasis},
                   ${input.entityType},
                   ${relationship},
                   ${input.noDocumentsRequired},
                   ${input.expiryRestriction ?? "NONE"},
                   ${input.demonstration},
                   ${actorUserId}::uuid
            FROM app.agent_requirement_versions
            WHERE btrim(jurisdiction_country) IS NOT DISTINCT FROM ${country}::text
              AND jurisdiction_region IS NOT DISTINCT FROM ${region}::text
              AND jurisdiction_basis = ${input.jurisdictionBasis}
              AND entity_type = ${input.entityType}
              AND legal_relationship IS NOT DISTINCT FROM ${relationship}::text
            RETURNING id, version_number, title, status, jurisdiction_country, jurisdiction_region,
                      jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
                      demonstration, created_by, published_by
          `);
          const version = rows[0];
          if (!version) {
            return null;
          }
          for (const item of input.items) {
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO app.agent_requirement_items (version_id, item_kind, item_code, requirement)
              VALUES (${version.id}::uuid, ${item.kind}, ${item.code}, ${item.requirement})
            `);
          }
          return version;
        });
        if (!created) {
          return { status: "invalid", reason: "invalid_requirement" };
        }
        return { status: "ok", value: await viewFor(created) };
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_requirement" };
      }
    },

    async readRequirement(versionId) {
      const rows = await prisma.$queryRaw<VersionRow[]>(Prisma.sql`
        SELECT id, version_number, title, status, jurisdiction_country, jurisdiction_region,
               jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
               demonstration, created_by, published_by
        FROM app.agent_requirement_versions
        WHERE id = ${versionId}::uuid
      `);
      const row = rows[0];
      return row ? viewFor(row) : null;
    },

    async publishRequirement(actorUserId, versionId) {
      try {
        const published = await prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<VersionRow[]>(Prisma.sql`
            SELECT id, version_number, title, status, jurisdiction_country, jurisdiction_region,
                   jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
                   demonstration, created_by, published_by
            FROM app.agent_requirement_versions
            WHERE id = ${versionId}::uuid
            FOR UPDATE
          `);
          const draft = rows[0];
          if (!draft) {
            return { missing: true as const };
          }
          if (draft.status !== "DRAFT") {
            return { conflict: "not_draft" as const };
          }
          const required = await tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
            SELECT COUNT(*)::int AS count
            FROM app.agent_requirement_items
            WHERE version_id = ${draft.id}::uuid
              AND item_kind = 'DOCUMENT'
              AND requirement = 'REQUIRED'
          `);
          if (draft.no_documents_required && (required[0]?.count ?? 0) > 0) {
            return { conflict: "documents_marked_required" as const };
          }
          await tx.$executeRaw(Prisma.sql`
            UPDATE app.agent_requirement_versions
            SET status = 'RETIRED'
            WHERE status = 'PUBLISHED'
              AND id <> ${draft.id}::uuid
              AND btrim(jurisdiction_country) IS NOT DISTINCT FROM btrim(${draft.jurisdiction_country})
              AND jurisdiction_region IS NOT DISTINCT FROM ${draft.jurisdiction_region}::text
              AND jurisdiction_basis = ${draft.jurisdiction_basis}
              AND entity_type = ${draft.entity_type}
              AND legal_relationship IS NOT DISTINCT FROM ${draft.legal_relationship}::text
          `);
          const saved = await tx.$queryRaw<VersionRow[]>(Prisma.sql`
            UPDATE app.agent_requirement_versions
            SET status = 'PUBLISHED',
                published_by = ${actorUserId}::uuid,
                published_at = CURRENT_TIMESTAMP
            WHERE id = ${draft.id}::uuid
            RETURNING id, version_number, title, status, jurisdiction_country, jurisdiction_region,
                      jurisdiction_basis, entity_type, legal_relationship, no_documents_required,
                      demonstration, created_by, published_by
          `);
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
            VALUES (
              NULL,
              ${actorUserId}::uuid,
              'agent_requirement.published',
              'agent_requirement_version',
              ${draft.id}::uuid,
              jsonb_build_object(
                'country', ${draft.jurisdiction_country}::text,
                'region', ${draft.jurisdiction_region}::text,
                'basis', ${draft.jurisdiction_basis}::text,
                'entity', ${draft.entity_type}::text,
                'relationship', ${draft.legal_relationship}::text,
                'noDocumentsRequired', ${draft.no_documents_required}::boolean
              )
            )
          `);
          return { row: saved[0] };
        });
        if ("missing" in published) {
          return { status: "not_found" };
        }
        if ("forbidden" in published) {
          return { status: "forbidden" };
        }
        if ("conflict" in published && published.conflict) {
          return { status: "conflict", reason: published.conflict };
        }
        return published.row ? { status: "ok", value: await viewFor(published.row) } : { status: "not_found" };
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_requirement" };
      }
    },

    async effectiveChecklist(scope) {
      const version = await publishedScope(scope);
      if (!version) {
        return previewFrom(null, false, []);
      }
      return previewFrom(version.id, version.no_documents_required, await itemsFor(version.id));
    },
  };
}
