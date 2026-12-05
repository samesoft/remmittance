import { createHash, randomBytes } from "node:crypto";
import type { AgentLegalResult, ChecklistItem, JurisdictionBasis, LegalRelationship } from "./agent-legal";
import { catalogCity } from "./city-catalog";
import { Prisma, PrismaClient } from "./generated/prisma/client";

export type SetupDraft = {
  legalName?: string | null;
  tradingName?: string | null;
  outletName?: string | null;
  legalRelationship?: LegalRelationship | null;
  email?: string | null;
  phone?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  locality?: string | null;
  region?: string | null;
  postalCode?: string | null;
  countryCode?: string | null;
  operatingCountry?: string | null;
};

export type SetupChecklistItem = ChecklistItem & {
  appliesBecause: string;
  missing: boolean;
};

export type AgentSetupView = {
  displayStatus: string;
  status: string;
  canEdit: boolean;
  canReview: boolean;
  ownSubmission: boolean;
  countryFromMainAgent: boolean;
  receiptName: string | null;
  approvedLegalName: string | null;
  draft: SetupDraft;
  checklist: {
    outcome: "setup_required" | "configuration_needed" | "ready";
    noDocumentsRequired: boolean;
    expiryRestriction: "NONE" | "BLOCK_NEW_TRANSFERS";
    needed: string | null;
    items: SetupChecklistItem[];
  };
  registrations: Array<{
    id: string;
    registrationType: string;
    identifier: string;
    expiresOn: string | null;
    lifecycle: string;
  }>;
  documents: Array<{
    id: string;
    documentCode: string;
    scanStatus: string;
    reviewStatus: string;
    replacesDocumentId: string | null;
  }>;
};

export type SetupDraftInput = SetupDraft & {
  mainAgentId: string;
  subAgentId?: string | null;
};

export type AgentSetupRepository = {
  mainAgentForSub(subAgentId: string): Promise<string | null>;
  read(actorUserId: string, mainAgentId: string, subAgentId?: string | null): Promise<AgentLegalResult<AgentSetupView>>;
  readSub(actorUserId: string, subAgentId: string): Promise<AgentLegalResult<AgentSetupView>>;
  saveDraft(actorUserId: string, input: SetupDraftInput): Promise<AgentLegalResult<AgentSetupView>>;
  submit(actorUserId: string, mainAgentId: string, subAgentId?: string | null): Promise<AgentLegalResult<AgentSetupView>>;
  decide(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string | null,
    decision: "APPROVED" | "CHANGES_REQUESTED",
    note?: string | null,
  ): Promise<AgentLegalResult<AgentSetupView>>;
  addRegistration(
    actorUserId: string,
    input: {
      mainAgentId: string;
      subAgentId?: string | null;
      registrationType: string;
      issuingAuthority: string;
      identifier: string;
      issuedOn?: string | null;
      expiresOn?: string | null;
    },
  ): Promise<AgentLegalResult<AgentSetupView>>;
  openUpload(
    actorUserId: string,
    input: {
      mainAgentId: string;
      subAgentId?: string | null;
      registrationId?: string | null;
      documentCode: string;
      fileName: string;
      contentType: string;
      byteSize: number;
      previousDocumentId?: string | null;
    },
  ): Promise<AgentLegalResult<{ documentId: string; uploadToken: string; expiresAt: string }>>;
  finishUpload(
    actorUserId: string,
    input: { token: string; bytes: Buffer; detectedType: string | null },
    effects: {
      writeQuarantine: (objectKey: string, bytes: Buffer, contentType: string) => Promise<void>;
      promote: (objectKey: string, bytes: Buffer, contentType: string) => Promise<void>;
      scan: () => Promise<"clean" | "rejected" | "unavailable">;
    },
  ): Promise<AgentLegalResult<{ documentId: string; scanStatus: string }>>;
  readFile(
    actorUserId: string,
    documentId: string,
    readFinal: (objectKey: string) => Promise<Buffer | null>,
  ): Promise<AgentLegalResult<{ contentType: string; bytes: Buffer }>>;
  grantReviewer(actorUserId: string, mainAgentId: string, reviewerUserId: string): Promise<AgentLegalResult<{ id: string }>>;
};

type Access = { editor: boolean; reviewer: boolean };
type CaseRow = SetupDraft & {
  id: string;
  status: string;
  submitted_by: string | null;
  approved_legal_name: string | null;
  approved_country_code: string | null;
  approved_region: string | null;
  approved_legal_relationship: LegalRelationship | null;
};
type RuleRow = {
  id: string;
  no_documents_required: boolean;
  expiry_restriction: "NONE" | "BLOCK_NEW_TRANSFERS";
  jurisdiction_basis: JurisdictionBasis;
};
type RegistrationRow = {
  id: string;
  registration_type: string;
  identifier: string;
  expires_on: Date | null;
  lifecycle: string;
  expired: boolean;
};
type DocumentRow = {
  id: string;
  document_code: string;
  scan_status: string;
  review_status: string;
  previous_document_id: string | null;
};

const labels: Record<string, string> = {
  SETUP_REQUIRED: "Setup required",
  DRAFT: "Draft",
  PENDING_REVIEW: "Pending review",
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  EXPIRED: "Expired",
};

function isoCountry(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

type OverviewSeed = {
  legalName: string | null;
  tradingName: string | null;
  outletName: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  operatingCountry: string | null;
};

function prefer(saved: string | null | undefined, overview: string | null | undefined): string | null {
  return blank(saved) ?? blank(overview);
}

async function readMainOverview(prisma: PrismaClient, mainAgentId: string): Promise<OverviewSeed | null> {
  const rows = await prisma.$queryRaw<Array<{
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
    operating_country: string | null;
  }>>(Prisma.sql`
    SELECT legal_name, trading_name, email, phone, address_line1, address_line2, locality, region, postal_code,
           btrim(country_code) AS country_code, btrim(operating_country) AS operating_country
    FROM app.main_agents
    WHERE id = ${mainAgentId}::uuid
  `);
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    legalName: blank(row.legal_name),
    tradingName: blank(row.trading_name),
    outletName: null,
    email: blank(row.email),
    phone: blank(row.phone),
    addressLine1: blank(row.address_line1),
    addressLine2: blank(row.address_line2),
    locality: blank(row.locality),
    region: blank(row.region),
    postalCode: blank(row.postal_code),
    countryCode: isoCountry(row.country_code),
    operatingCountry: isoCountry(row.operating_country),
  };
}

async function readBranchOverview(prisma: PrismaClient, subAgentId: string): Promise<OverviewSeed | null> {
  const rows = await prisma.$queryRaw<Array<{
    name: string | null;
    legal_name: string | null;
    email: string | null;
    phone: string | null;
    address_line1: string | null;
    address_line2: string | null;
    locality: string | null;
    region: string | null;
    postal_code: string | null;
    country_code: string | null;
  }>>(Prisma.sql`
    SELECT name, legal_name, email, phone, address_line1, address_line2, locality, region, postal_code,
           btrim(country_code) AS country_code
    FROM app.sub_agents
    WHERE id = ${subAgentId}::uuid
  `);
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    legalName: blank(row.legal_name),
    tradingName: null,
    outletName: blank(row.name),
    email: blank(row.email),
    phone: blank(row.phone),
    addressLine1: blank(row.address_line1),
    addressLine2: blank(row.address_line2),
    locality: blank(row.locality),
    region: blank(row.region),
    postalCode: blank(row.postal_code),
    countryCode: isoCountry(row.country_code),
    operatingCountry: null,
  };
}

function blank(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length === 0 ? null : trimmed;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function failure(error: unknown): AgentLegalResult<never> | null {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("duplicates the parent identifier")) {
    return { status: "conflict", reason: "parent_registration_duplicated" };
  }
  if (message.includes("branch_uses_parent_identity") || message.includes("agent_legal_cases_branch_name")) {
    return { status: "invalid", reason: "branch_uses_parent_identity" };
  }
  if (message.includes("not_found") || message.includes("02000")) {
    return { status: "not_found" };
  }
  if (message.includes("forbidden") || message.includes("42501")) {
    return { status: "forbidden" };
  }
  return null;
}

function appliesBecause(basis: JurisdictionBasis): string {
  return basis === "OUTLET_OPERATION" ? "Outlet location" : "Registration country";
}

const entityLabel: Record<string, string> = {
  MAIN_AGENT: "Main agent",
  SUB_AGENT: "Sub-agent",
};
const basisLabel: Record<string, string> = {
  BUSINESS_REGISTRATION: "Business registration",
  OUTLET_OPERATION: "Outlet operation",
};
const relationshipLabel: Record<string, string> = {
  BRANCH_OF_MAIN_AGENT: "Branch of the main agent",
  SEPARATELY_REGISTERED_SUB_AGENT: "Separately registered",
};

export type SavedRequirement = {
  title: string;
  status: string;
  region: string | null;
  basis: string;
  entity: string;
  relationship: string | null;
};

function named(labels: Record<string, string>, value: string): string {
  return labels[value] ?? value.replaceAll("_", " ").toLowerCase();
}

export function requirementGapMessage(input: {
  countryCode: string | null;
  countryName: string | null;
  entity: "MAIN_AGENT" | "SUB_AGENT";
  basis: "BUSINESS_REGISTRATION" | "OUTLET_OPERATION";
  relationship: string | null;
  region: string | null;
  saved: SavedRequirement[];
}): string {
  const code = input.countryCode ?? "";
  const place = input.countryName && code ? `${input.countryName} (${code})` : code || "the registration country";
  const parts = [
    `Country ${code || "not set"}`,
    `Entity ${named(entityLabel, input.entity)}`,
    `Basis ${named(basisLabel, input.basis)}`,
  ];
  if (input.entity === "SUB_AGENT") {
    parts.push(`Legal relationship ${named(relationshipLabel, input.relationship ?? "") || "not set"}`);
  }
  parts.push(input.region ? `Region ${input.region}` : "Region left blank");
  const expected = parts.length <= 1 ? parts[0] ?? "" : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  const relationshipPart =
    input.entity === "SUB_AGENT"
      ? `, Legal relationship ${named(relationshipLabel, input.relationship ?? "") || "not set"}`
      : "";
  const instruction =
    input.saved.length === 0
      ? `one default with Country left blank, Entity ${named(entityLabel, input.entity)}, Basis ${named(basisLabel, input.basis)}${relationshipPart}, and Region left blank. That default covers every country. A country rule replaces it only where that country differs`
      : `a rule with ${expected}`;
  const notes = input.saved
    .slice(0, 3)
    .map((row) => describeSavedRequirement(row, input))
    .filter((line) => line.length > 0);
  const saved =
    input.saved.length === 0
      ? ` Nothing is saved for ${place}.`
      : notes.length > 0
        ? ` ${notes.join(" ")}`
        : ` A saved rule for ${place} already has those values.`;
  const more = input.saved.length > 3 ? ` ${input.saved.length - 3} more saved rules for this country are not listed here.` : "";
  return `This profile cannot be submitted. No published agent requirement matches ${place}. In Agent requirements, publish ${instruction}.${saved}${more} A draft does not count until you publish it. City and operating country are not part of this match.`;
}

function describeSavedRequirement(
  row: SavedRequirement,
  expected: {
    entity: "MAIN_AGENT" | "SUB_AGENT";
    basis: "BUSINESS_REGISTRATION" | "OUTLET_OPERATION";
    relationship: string | null;
    region: string | null;
  },
): string {
  const title = row.title.trim() || "Untitled";
  const gaps: string[] = [];
  if (row.status !== "PUBLISHED") {
    gaps.push(row.status === "DRAFT" ? "it is still a draft" : `its status is ${row.status.toLowerCase()}`);
  }
  if (row.entity !== expected.entity) {
    gaps.push(`Entity is ${named(entityLabel, row.entity)}, not ${named(entityLabel, expected.entity)}`);
  }
  if (row.basis !== expected.basis) {
    gaps.push(`Basis is ${named(basisLabel, row.basis)}, not ${named(basisLabel, expected.basis)}`);
  }
  const rowRelationship = blank(row.relationship);
  const expectedRelationship = expected.entity === "MAIN_AGENT" ? null : expected.relationship;
  if (rowRelationship !== expectedRelationship) {
    gaps.push(
      expectedRelationship
        ? `Legal relationship is ${named(relationshipLabel, rowRelationship ?? "") || "blank"}, not ${named(relationshipLabel, expectedRelationship)}`
        : `Legal relationship is ${named(relationshipLabel, rowRelationship ?? "")}, and a main-agent rule must leave it blank`,
    );
  }
  const rowRegion = blank(row.region);
  const expectedRegion = blank(expected.region);
  if (rowRegion && rowRegion !== expectedRegion) {
    gaps.push(
      expectedRegion
        ? `Region is ${rowRegion}, not ${expectedRegion} or blank`
        : `Region is ${rowRegion}, and this profile leaves Region blank`,
    );
  }
  if (gaps.length === 0) {
    return "";
  }
  return `"${title}" does not match because ${gaps.join("; ")}.`;
}

async function neededConfiguration(prisma: PrismaClient, draft: SetupDraft, subAgentId: string | null): Promise<string> {
  const outlet = subAgentId !== null;
  const separate = draft.legalRelationship === "SEPARATELY_REGISTERED_SUB_AGENT";
  const entity = outlet ? "SUB_AGENT" : "MAIN_AGENT";
  const basis = outlet && !separate ? "OUTLET_OPERATION" : "BUSINESS_REGISTRATION";
  const relationship = entity === "MAIN_AGENT" ? null : draft.legalRelationship ?? null;
  const region = blank(draft.region);
  const country = draft.countryCode ?? "";
  const names = country
    ? await prisma.$queryRaw<Array<{ name: string }>>(Prisma.sql`
        SELECT name FROM app.country_catalog WHERE btrim(code) = ${country} LIMIT 1
      `)
    : [];
  const saved = country
    ? await prisma.$queryRaw<SavedRequirement[]>(Prisma.sql`
        SELECT title,
               status,
               jurisdiction_region AS region,
               jurisdiction_basis AS basis,
               entity_type AS entity,
               legal_relationship AS relationship
        FROM app.agent_requirement_versions
        WHERE btrim(jurisdiction_country) = ${country}
           OR jurisdiction_country IS NULL
        ORDER BY CASE status WHEN 'PUBLISHED' THEN 0 WHEN 'DRAFT' THEN 1 ELSE 2 END, title
      `)
    : [];
  return requirementGapMessage({
    countryCode: country || null,
    countryName: names[0]?.name ?? null,
    entity,
    basis,
    relationship,
    region,
    saved,
  });
}

function dateOnly(value: Date | null): string | null {
  if (!value) {
    return null;
  }
  return value.toISOString().slice(0, 10);
}

export function createAgentSetup(prisma: PrismaClient): AgentSetupRepository {
  async function access(actorUserId: string, mainAgentId: string, subAgentId: string | null): Promise<Access> {
    const rows = await prisma.$queryRaw<Array<{ editor: boolean; reviewer: boolean }>>(Prisma.sql`
      SELECT app.agent_profile_can_edit(${actorUserId}::uuid, ${mainAgentId}::uuid, ${subAgentId}::uuid) AS editor,
             app.agent_profile_can_review(${actorUserId}::uuid, ${mainAgentId}::uuid) AS reviewer
    `);
    return { editor: rows[0]?.editor === true, reviewer: rows[0]?.reviewer === true };
  }

  async function ownerExists(mainAgentId: string, subAgentId: string | null): Promise<boolean> {
    if (!subAgentId) {
      const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM app.main_agents WHERE id = ${mainAgentId}::uuid
      `);
      return Boolean(rows[0]);
    }
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM app.sub_agents WHERE id = ${subAgentId}::uuid AND main_agent_id = ${mainAgentId}::uuid
    `);
    return Boolean(rows[0]);
  }

  async function loadCase(mainAgentId: string, subAgentId: string | null): Promise<CaseRow | null> {
    const rows = await prisma.$queryRaw<CaseRow[]>(Prisma.sql`
      SELECT id, status, submitted_by,
             draft_legal_name AS "legalName", draft_trading_name AS "tradingName",
             draft_outlet_name AS "outletName", draft_legal_relationship AS "legalRelationship",
             draft_email AS email, draft_phone AS phone,
             draft_address_line1 AS "addressLine1", draft_address_line2 AS "addressLine2",
             draft_locality AS locality, draft_region AS region, draft_postal_code AS "postalCode",
             btrim(draft_country_code) AS "countryCode",
             approved_legal_name, btrim(approved_country_code) AS approved_country_code,
             approved_region, approved_legal_relationship
      FROM app.agent_legal_cases
      WHERE main_agent_id = ${mainAgentId}::uuid
        AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
    `);
    return rows[0] ?? null;
  }

  async function registrations(mainAgentId: string, subAgentId: string | null): Promise<RegistrationRow[]> {
    return prisma.$queryRaw<RegistrationRow[]>(Prisma.sql`
      SELECT id, registration_type, identifier, expires_on, lifecycle,
             (expires_on IS NOT NULL AND expires_on < CURRENT_DATE) AS expired
      FROM app.organization_registrations
      WHERE main_agent_id = ${mainAgentId}::uuid
        AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
        AND lifecycle <> 'RECORDED'
      ORDER BY created_at
    `);
  }

  async function documents(mainAgentId: string, subAgentId: string | null): Promise<DocumentRow[]> {
    return prisma.$queryRaw<DocumentRow[]>(Prisma.sql`
      SELECT id, document_code, scan_status, review_status, previous_document_id
      FROM app.agent_documents
      WHERE main_agent_id = ${mainAgentId}::uuid
        AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
      ORDER BY created_at
    `);
  }

  async function ruleFor(draft: SetupDraft, subAgentId: string | null): Promise<RuleRow | null> {
    if (!draft.countryCode || (subAgentId && !draft.legalRelationship)) {
      return null;
    }
    const basis: JurisdictionBasis =
      subAgentId && draft.legalRelationship !== "SEPARATELY_REGISTERED_SUB_AGENT"
        ? "OUTLET_OPERATION"
        : "BUSINESS_REGISTRATION";
    const entity = subAgentId ? "SUB_AGENT" : "MAIN_AGENT";
    const relationship = entity === "MAIN_AGENT" ? null : draft.legalRelationship;
    const region = blank(draft.region);
    const rows = await prisma.$queryRaw<RuleRow[]>(Prisma.sql`
      SELECT id, no_documents_required, expiry_restriction, jurisdiction_basis
      FROM app.agent_requirement_versions
      WHERE status = 'PUBLISHED'
        AND jurisdiction_basis = ${basis}
        AND entity_type = ${entity}
        AND legal_relationship IS NOT DISTINCT FROM ${relationship}::text
        AND (
          (
            btrim(jurisdiction_country) = ${draft.countryCode}
            AND (jurisdiction_region IS NULL OR jurisdiction_region = ${region}::text)
          )
          OR (jurisdiction_country IS NULL AND jurisdiction_region IS NULL)
        )
      ORDER BY CASE
                 WHEN btrim(jurisdiction_country) = ${draft.countryCode}
                  AND jurisdiction_region IS NOT DISTINCT FROM ${region}::text
                  AND ${region}::text IS NOT NULL THEN 0
                 WHEN btrim(jurisdiction_country) = ${draft.countryCode}
                  AND jurisdiction_region IS NULL THEN 1
                 ELSE 2
               END,
               version_number DESC
      LIMIT 1
    `);
    return rows[0] ?? null;
  }

  async function itemsFor(versionId: string): Promise<ChecklistItem[]> {
    const rows = await prisma.$queryRaw<ChecklistItem[]>(Prisma.sql`
      SELECT item_kind AS kind, item_code AS code, requirement
      FROM app.agent_requirement_items
      WHERE version_id = ${versionId}::uuid
      ORDER BY item_kind, item_code
    `);
    return rows.filter((item) => item.requirement !== "NOT_APPLICABLE");
  }

  function currentDocuments(rows: DocumentRow[]): DocumentRow[] {
    const replaced = new Set(rows.map((row) => row.previous_document_id).filter((id): id is string => Boolean(id)));
    return rows.filter((row) => !replaced.has(row.id));
  }

  function expired(row: RegistrationRow): boolean {
    return row.expired === true;
  }

  async function present(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string | null,
    rights: Access,
  ): Promise<AgentSetupView> {
    const [legalCase, overview, registrationRows, documentRows, receiptRows] = await Promise.all([
      loadCase(mainAgentId, subAgentId),
      readMainOverview(prisma, mainAgentId),
      registrations(mainAgentId, subAgentId),
      documents(mainAgentId, subAgentId),
      prisma.$queryRaw<Array<{ name: string | null }>>(Prisma.sql`
        SELECT app.agent_receipt_business_name(${mainAgentId}::uuid, ${subAgentId}::uuid) AS name
      `),
    ]);
    const profile = subAgentId ? null : overview;
    const inheritedCountry = subAgentId ? overview?.countryCode ?? null : null;
    const draft: SetupDraft = {
      legalName: prefer(legalCase?.legalName, profile?.legalName),
      tradingName: prefer(legalCase?.tradingName, profile?.tradingName),
      outletName: legalCase?.outletName ?? null,
      legalRelationship: legalCase?.legalRelationship ?? null,
      email: prefer(legalCase?.email, profile?.email),
      phone: prefer(legalCase?.phone, profile?.phone),
      addressLine1: prefer(legalCase?.addressLine1, profile?.addressLine1),
      addressLine2: prefer(legalCase?.addressLine2, profile?.addressLine2),
      locality: prefer(legalCase?.locality, profile?.locality),
      region: prefer(legalCase?.region, profile?.region),
      postalCode: prefer(legalCase?.postalCode, profile?.postalCode),
      countryCode: inheritedCountry ?? prefer(legalCase?.countryCode, profile?.countryCode),
      operatingCountry: overview?.operatingCountry ?? profile?.countryCode ?? null,
    };
    const stored = legalCase?.status ?? "SETUP_REQUIRED";
    const matched = await ruleFor(draft, subAgentId);
    const activeDocuments = currentDocuments(documentRows);
    let items: SetupChecklistItem[] = [];
    let outcome: AgentSetupView["checklist"]["outcome"];
    if (!draft.countryCode || (subAgentId && !draft.legalRelationship)) {
      outcome = "setup_required";
    } else if (!matched) {
      outcome = "configuration_needed";
    } else {
      outcome = "ready";
      const because = appliesBecause(matched.jurisdiction_basis);
      const source = await itemsFor(matched.id);
      items = source.map((item) => {
        const missingRegistration =
          item.kind === "REGISTRATION" &&
          !registrationRows.some(
            (row) =>
              row.registration_type === item.code &&
              row.identifier.trim().length > 0 &&
              row.lifecycle !== "CHANGES_REQUESTED" &&
              !expired(row),
          );
        const missingDocument =
          item.kind === "DOCUMENT" &&
          !matched.no_documents_required &&
          !activeDocuments.some((row) => row.document_code === item.code && row.scan_status === "CLEAN" && row.review_status !== "REJECTED");
        return {
          ...item,
          appliesBecause: because,
          missing: item.requirement === "REQUIRED" && (missingRegistration || missingDocument),
        };
      });
    }
    const permitExpired =
      stored === "APPROVED" &&
      items.some((item) => item.kind === "REGISTRATION" && item.requirement === "REQUIRED" && item.missing);
    const display = permitExpired ? "EXPIRED" : stored;
    return {
      displayStatus: labels[display] ?? "Setup required",
      status: stored,
      canEdit: rights.editor && stored !== "PENDING_REVIEW",
      canReview: (rights.reviewer || rights.editor) && stored === "PENDING_REVIEW",
      ownSubmission: legalCase?.submitted_by === actorUserId,
      countryFromMainAgent: Boolean(subAgentId && inheritedCountry),
      receiptName: receiptRows[0]?.name ?? null,
      approvedLegalName: legalCase?.approved_legal_name ?? null,
      draft,
      checklist: {
        outcome,
        noDocumentsRequired: matched?.no_documents_required === true,
        expiryRestriction: matched?.expiry_restriction ?? "NONE",
        needed: outcome === "configuration_needed" ? await neededConfiguration(prisma, draft, subAgentId) : null,
        items,
      },
      registrations: registrationRows.map((row) => ({
        id: row.id,
        registrationType: row.registration_type,
        identifier: row.identifier,
        expiresOn: dateOnly(row.expires_on),
        lifecycle: row.lifecycle,
      })),
      documents: documentRows.map((row) => ({
        id: row.id,
        documentCode: row.document_code,
        scanStatus: row.scan_status,
        reviewStatus: row.review_status,
        replacesDocumentId: row.previous_document_id,
      })),
    };
  }

  async function visible(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string | null,
  ): Promise<AgentLegalResult<AgentSetupView>> {
    const [exists, rights] = await Promise.all([
      ownerExists(mainAgentId, subAgentId),
      access(actorUserId, mainAgentId, subAgentId),
    ]);
    if (!exists || (!rights.editor && !rights.reviewer)) {
      return { status: "not_found" };
    }
    return { status: "ok", value: await present(actorUserId, mainAgentId, subAgentId, rights) };
  }

  async function readSub(actorUserId: string, subAgentId: string): Promise<AgentLegalResult<AgentSetupView>> {
    const mainOf = () => Prisma.sql`(SELECT main_agent_id FROM app.sub_agents WHERE id = ${subAgentId}::uuid)`;
    const [located, rightsRows, legalRows, countryRows, registrationRows, documentRows, receiptRows] = await Promise.all([
      prisma.$queryRaw<Array<{ main_agent_id: string }>>(Prisma.sql`
        SELECT main_agent_id FROM app.sub_agents WHERE id = ${subAgentId}::uuid
      `),
      prisma.$queryRaw<Array<{ editor: boolean; reviewer: boolean }>>(Prisma.sql`
        SELECT app.agent_profile_can_edit(${actorUserId}::uuid, ${mainOf()}, ${subAgentId}::uuid) AS editor,
               app.agent_profile_can_review(${actorUserId}::uuid, ${mainOf()}) AS reviewer
      `),
      prisma.$queryRaw<CaseRow[]>(Prisma.sql`
        SELECT id, status, submitted_by,
               draft_legal_name AS "legalName", draft_trading_name AS "tradingName",
               draft_outlet_name AS "outletName", draft_legal_relationship AS "legalRelationship",
               draft_email AS email, draft_phone AS phone,
               draft_address_line1 AS "addressLine1", draft_address_line2 AS "addressLine2",
               draft_locality AS locality, draft_region AS region, draft_postal_code AS "postalCode",
               btrim(draft_country_code) AS "countryCode",
               approved_legal_name, btrim(approved_country_code) AS approved_country_code,
               approved_region, approved_legal_relationship
        FROM app.agent_legal_cases
        WHERE main_agent_id = ${mainOf()}
          AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
      `),
      prisma.$queryRaw<Array<{ country_code: string | null; operating_country: string | null }>>(Prisma.sql`
        SELECT btrim(country_code) AS country_code, btrim(operating_country) AS operating_country
        FROM app.main_agents
        WHERE id = ${mainOf()}
      `),
      prisma.$queryRaw<RegistrationRow[]>(Prisma.sql`
        SELECT id, registration_type, identifier, expires_on, lifecycle,
               (expires_on IS NOT NULL AND expires_on < CURRENT_DATE) AS expired
        FROM app.organization_registrations
        WHERE main_agent_id = ${mainOf()}
          AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
          AND lifecycle <> 'RECORDED'
        ORDER BY created_at
      `),
      prisma.$queryRaw<DocumentRow[]>(Prisma.sql`
        SELECT id, document_code, scan_status, review_status, previous_document_id
        FROM app.agent_documents
        WHERE main_agent_id = ${mainOf()}
          AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
        ORDER BY created_at
      `),
      prisma.$queryRaw<Array<{ name: string | null }>>(Prisma.sql`
        SELECT app.agent_receipt_business_name(${mainOf()}, ${subAgentId}::uuid) AS name
      `),
    ]);
    const mainAgentId = located[0]?.main_agent_id;
    const rights = { editor: rightsRows[0]?.editor === true, reviewer: rightsRows[0]?.reviewer === true };
    if (!mainAgentId || (!rights.editor && !rights.reviewer)) {
      return { status: "not_found" };
    }
    const legalCase = legalRows[0] ?? null;
    const branch = await readBranchOverview(prisma, subAgentId);
    const parentCountry = isoCountry(countryRows[0]?.country_code);
    const draft: SetupDraft = {
      legalName: prefer(legalCase?.legalName, branch?.legalName),
      tradingName: legalCase?.tradingName ?? null,
      outletName: prefer(legalCase?.outletName, branch?.outletName),
      legalRelationship: legalCase?.legalRelationship ?? null,
      email: prefer(legalCase?.email, branch?.email),
      phone: prefer(legalCase?.phone, branch?.phone),
      addressLine1: prefer(legalCase?.addressLine1, branch?.addressLine1),
      addressLine2: prefer(legalCase?.addressLine2, branch?.addressLine2),
      locality: prefer(legalCase?.locality, branch?.locality),
      region: prefer(legalCase?.region, branch?.region),
      postalCode: prefer(legalCase?.postalCode, branch?.postalCode),
      countryCode: parentCountry ?? prefer(legalCase?.countryCode, branch?.countryCode),
      operatingCountry: isoCountry(countryRows[0]?.operating_country),
    };
    const stored = legalCase?.status ?? "SETUP_REQUIRED";
    const matched = await ruleFor(draft, subAgentId);
    const activeDocuments = currentDocuments(documentRows);
    let items: SetupChecklistItem[] = [];
    let outcome: AgentSetupView["checklist"]["outcome"];
    if (!draft.countryCode || !draft.legalRelationship) {
      outcome = "setup_required";
    } else if (!matched) {
      outcome = "configuration_needed";
    } else {
      outcome = "ready";
      const because = appliesBecause(matched.jurisdiction_basis);
      const source = await itemsFor(matched.id);
      items = source.map((item) => {
        const missingRegistration =
          item.kind === "REGISTRATION" &&
          !registrationRows.some(
            (row) =>
              row.registration_type === item.code &&
              row.identifier.trim().length > 0 &&
              row.lifecycle !== "CHANGES_REQUESTED" &&
              !expired(row),
          );
        const missingDocument =
          item.kind === "DOCUMENT" &&
          !matched.no_documents_required &&
          !activeDocuments.some((row) => row.document_code === item.code && row.scan_status === "CLEAN" && row.review_status !== "REJECTED");
        return {
          ...item,
          appliesBecause: because,
          missing: item.requirement === "REQUIRED" && (missingRegistration || missingDocument),
        };
      });
    }
    const permitExpired =
      stored === "APPROVED" &&
      items.some((item) => item.kind === "REGISTRATION" && item.requirement === "REQUIRED" && item.missing);
    const display = permitExpired ? "EXPIRED" : stored;
    return {
      status: "ok",
      value: {
        displayStatus: labels[display] ?? "Setup required",
        status: stored,
        canEdit: rights.editor && stored !== "PENDING_REVIEW",
        canReview: (rights.reviewer || rights.editor) && stored === "PENDING_REVIEW",
        ownSubmission: legalCase?.submitted_by === actorUserId,
        countryFromMainAgent: parentCountry !== null,
        receiptName: receiptRows[0]?.name ?? null,
        approvedLegalName: legalCase?.approved_legal_name ?? null,
        draft,
        checklist: {
          outcome,
          noDocumentsRequired: matched?.no_documents_required === true,
          expiryRestriction: matched?.expiry_restriction ?? "NONE",
          needed: outcome === "configuration_needed" ? await neededConfiguration(prisma, draft, subAgentId) : null,
          items,
        },
        registrations: registrationRows.map((row) => ({
          id: row.id,
          registrationType: row.registration_type,
          identifier: row.identifier,
          expiresOn: dateOnly(row.expires_on),
          lifecycle: row.lifecycle,
        })),
        documents: documentRows.map((row) => ({
          id: row.id,
          documentCode: row.document_code,
          scanStatus: row.scan_status,
          reviewStatus: row.review_status,
          replacesDocumentId: row.previous_document_id,
        })),
      },
    };
  }

  async function audit(mainAgentId: string, actorUserId: string, action: string, entityId: string): Promise<void> {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (${mainAgentId}::uuid, ${actorUserId}::uuid, ${action}, 'agent_legal_case', ${entityId}::uuid, '{}'::jsonb)
    `);
  }

  return {
    async mainAgentForSub(subAgentId) {
      const rows = await prisma.$queryRaw<Array<{ main_agent_id: string }>>(Prisma.sql`
        SELECT main_agent_id FROM app.sub_agents WHERE id = ${subAgentId}::uuid
      `);
      return rows[0]?.main_agent_id ?? null;
    },
    read: visible,
    readSub,

    async saveDraft(actorUserId, input) {
      const subAgentId = input.subAgentId ?? null;
      const rights = await access(actorUserId, input.mainAgentId, subAgentId);
      if (!rights.editor || !(await ownerExists(input.mainAgentId, subAgentId))) {
        return { status: "not_found" };
      }
      const existing = await loadCase(input.mainAgentId, subAgentId);
      if (existing?.status === "PENDING_REVIEW") {
        return { status: "conflict", reason: "pending_review" };
      }
      const inherited = subAgentId ? (await readMainOverview(prisma, input.mainAgentId))?.countryCode ?? null : null;
      const country = inherited ?? blank(input.countryCode)?.toUpperCase() ?? null;
      const relationship = subAgentId ? input.legalRelationship : null;
      const legalName = relationship === "BRANCH_OF_MAIN_AGENT" ? null : blank(input.legalName);
      const status = country && (!subAgentId || relationship) ? "DRAFT" : "SETUP_REQUIRED";
      const requestedCity = blank(input.locality);
      let locality = requestedCity;
      if (requestedCity) {
        if (!country) {
          return { status: "invalid", reason: "invalid_profile" };
        }
        const city = await catalogCity(prisma, country, requestedCity);
        if (!city) {
          return { status: "invalid", reason: "invalid_profile" };
        }
        locality = city.name;
      }
      try {
        const saved = existing
          ? await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
              UPDATE app.agent_legal_cases
              SET status = ${status},
                  draft_legal_name = ${legalName},
                  draft_trading_name = ${blank(input.tradingName)},
                  draft_outlet_name = ${blank(input.outletName)},
                  draft_legal_relationship = ${relationship}::text,
                  draft_email = ${blank(input.email)},
                  draft_phone = ${blank(input.phone)},
                  draft_address_line1 = ${blank(input.addressLine1)},
                  draft_address_line2 = ${blank(input.addressLine2)},
                  draft_locality = ${locality},
                  draft_region = ${blank(input.region)},
                  draft_postal_code = ${blank(input.postalCode)},
                  draft_country_code = ${country},
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ${existing.id}::uuid
              RETURNING id
            `)
          : await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
              INSERT INTO app.agent_legal_cases (
                main_agent_id, sub_agent_id, status, draft_legal_name, draft_trading_name, draft_outlet_name,
                draft_legal_relationship, draft_email, draft_phone, draft_address_line1, draft_address_line2,
                draft_locality, draft_region, draft_postal_code, draft_country_code
              ) VALUES (
                ${input.mainAgentId}::uuid, ${subAgentId}::uuid, ${status}, ${legalName}, ${blank(input.tradingName)},
                ${blank(input.outletName)}, ${relationship}::text, ${blank(input.email)}, ${blank(input.phone)},
                ${blank(input.addressLine1)}, ${blank(input.addressLine2)}, ${locality},
                ${blank(input.region)}, ${blank(input.postalCode)}, ${country}
              )
              RETURNING id
            `);
        const id = saved[0]?.id;
        if (!id) {
          return { status: "not_found" };
        }
        if (subAgentId) {
          await prisma.$executeRaw(Prisma.sql`
            UPDATE app.sub_agents
            SET country_code = ${country},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ${subAgentId}::uuid AND main_agent_id = ${input.mainAgentId}::uuid
          `);
        }
        if (!subAgentId && input.operatingCountry !== undefined) {
          const operating = blank(input.operatingCountry)?.toUpperCase() ?? null;
          await prisma.$executeRaw(Prisma.sql`
            UPDATE app.main_agents
            SET operating_country = ${operating},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ${input.mainAgentId}::uuid
          `);
        }
        await audit(input.mainAgentId, actorUserId, "agent_legal.draft_saved", id);
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_profile" };
      }
      return visible(actorUserId, input.mainAgentId, subAgentId);
    },

    async submit(actorUserId, mainAgentId, subAgentId) {
      const owner = subAgentId ?? null;
      const current = await visible(actorUserId, mainAgentId, owner);
      if (current.status !== "ok") {
        return current;
      }
      if (!current.value.canEdit) {
        return { status: "conflict", reason: "pending_review" };
      }
      if (current.value.checklist.outcome === "configuration_needed") {
        return {
          status: "invalid",
          reason: "configuration_needed",
          message: current.value.checklist.needed ?? (await neededConfiguration(prisma, current.value.draft, owner)),
        };
      }
      const draft = current.value.draft;
      const branch = draft.legalRelationship === "BRANCH_OF_MAIN_AGENT";
      const profileReady = Boolean(
        draft.countryCode && draft.addressLine1 && draft.locality &&
        (owner ? draft.outletName && draft.legalRelationship : draft.legalName && draft.email && draft.phone) &&
        (branch || (draft.legalName && draft.email && draft.phone)),
      );
      if (!profileReady || current.value.checklist.outcome !== "ready" || current.value.checklist.items.some((item) => item.missing)) {
        return { status: "invalid", reason: "incomplete" };
      }
      const legalCase = await loadCase(mainAgentId, owner);
      if (!legalCase) {
        return { status: "invalid", reason: "incomplete" };
      }
      await prisma.$executeRaw(Prisma.sql`
        UPDATE app.agent_legal_cases
        SET status = 'PENDING_REVIEW', submitted_by = ${actorUserId}::uuid, submitted_at = CURRENT_TIMESTAMP,
            reviewed_by = NULL, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${legalCase.id}::uuid
      `);
      await prisma.$executeRaw(Prisma.sql`
        UPDATE app.organization_registrations
        SET lifecycle = 'PENDING_REVIEW'
        WHERE main_agent_id = ${mainAgentId}::uuid
          AND sub_agent_id IS NOT DISTINCT FROM ${owner}::uuid
          AND lifecycle = 'DRAFT'
      `);
      await audit(mainAgentId, actorUserId, "agent_legal.submitted", legalCase.id);
      return visible(actorUserId, mainAgentId, owner);
    },

    async decide(actorUserId, mainAgentId, subAgentId, decision, note) {
      const rights = await access(actorUserId, mainAgentId, subAgentId);
      const legalCase = await loadCase(mainAgentId, subAgentId);
      if (!legalCase || legalCase.status !== "PENDING_REVIEW") {
        return { status: "not_found" };
      }
      if (!rights.reviewer && !rights.editor) {
        return { status: "not_found" };
      }
      if (decision === "CHANGES_REQUESTED") {
        await prisma.$executeRaw(Prisma.sql`
          UPDATE app.agent_legal_cases
          SET status = 'CHANGES_REQUESTED', reviewed_by = ${actorUserId}::uuid, reviewed_at = CURRENT_TIMESTAMP,
              review_note = ${blank(note)}, updated_at = CURRENT_TIMESTAMP
          WHERE id = ${legalCase.id}::uuid
        `);
        await audit(mainAgentId, actorUserId, "agent_legal.changes_requested", legalCase.id);
        return visible(actorUserId, mainAgentId, subAgentId);
      }
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw(Prisma.sql`
          UPDATE app.agent_legal_cases
          SET status = 'APPROVED',
              approved_legal_name = draft_legal_name,
              approved_trading_name = draft_trading_name,
              approved_outlet_name = draft_outlet_name,
              approved_legal_relationship = draft_legal_relationship,
              approved_email = draft_email,
              approved_phone = draft_phone,
              approved_address_line1 = draft_address_line1,
              approved_address_line2 = draft_address_line2,
              approved_locality = draft_locality,
              approved_region = draft_region,
              approved_postal_code = draft_postal_code,
              approved_country_code = draft_country_code,
              approved_at = CURRENT_TIMESTAMP,
              reviewed_by = ${actorUserId}::uuid,
              reviewed_at = CURRENT_TIMESTAMP,
              review_note = ${blank(note)},
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ${legalCase.id}::uuid
        `);
        if (subAgentId) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE app.sub_agents
            SET name = COALESCE(draft.draft_outlet_name, name),
                legal_relationship = draft.draft_legal_relationship,
                legal_name = CASE WHEN draft.draft_legal_relationship = 'SEPARATELY_REGISTERED_SUB_AGENT' THEN draft.draft_legal_name ELSE NULL END,
                email = draft.draft_email,
                phone = draft.draft_phone,
                address_line1 = draft.draft_address_line1,
                address_line2 = draft.draft_address_line2,
                locality = draft.draft_locality,
                region = draft.draft_region,
                postal_code = draft.draft_postal_code,
                country_code = COALESCE(
                  (SELECT NULLIF(btrim(country_code), '') FROM app.main_agents WHERE id = ${mainAgentId}::uuid),
                  draft.draft_country_code
                ),
                updated_by = ${actorUserId}::uuid,
                updated_at = CURRENT_TIMESTAMP
            FROM app.agent_legal_cases draft
            WHERE app.sub_agents.id = ${subAgentId}::uuid
              AND draft.id = ${legalCase.id}::uuid
          `);
          await tx.$executeRaw(Prisma.sql`
            UPDATE app.agent_legal_cases
            SET approved_country_code = COALESCE(
              (SELECT NULLIF(btrim(country_code), '') FROM app.main_agents WHERE id = ${mainAgentId}::uuid),
              approved_country_code
            )
            WHERE id = ${legalCase.id}::uuid
          `);
        } else {
          await tx.$executeRaw(Prisma.sql`
            UPDATE app.main_agents
            SET legal_name = draft.draft_legal_name,
                trading_name = draft.draft_trading_name,
                email = draft.draft_email,
                phone = draft.draft_phone,
                address_line1 = draft.draft_address_line1,
                address_line2 = draft.draft_address_line2,
                locality = draft.draft_locality,
                region = draft.draft_region,
                postal_code = draft.draft_postal_code,
                country_code = draft.draft_country_code,
                updated_by = ${actorUserId}::uuid,
                updated_at = CURRENT_TIMESTAMP
            FROM app.agent_legal_cases draft
            WHERE app.main_agents.id = ${mainAgentId}::uuid
              AND draft.id = ${legalCase.id}::uuid
          `);
        }
        await tx.$executeRaw(Prisma.sql`
          UPDATE app.organization_registrations
          SET lifecycle = 'APPROVED', verification_status = 'VERIFIED'
          WHERE main_agent_id = ${mainAgentId}::uuid
            AND sub_agent_id IS NOT DISTINCT FROM ${subAgentId}::uuid
            AND lifecycle IN ('DRAFT', 'PENDING_REVIEW')
        `);
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
          VALUES (${mainAgentId}::uuid, ${actorUserId}::uuid, 'agent_legal.approved', 'agent_legal_case', ${legalCase.id}::uuid, '{}'::jsonb)
        `);
      });
      return visible(actorUserId, mainAgentId, subAgentId);
    },

    async addRegistration(actorUserId, input) {
      const subAgentId = input.subAgentId ?? null;
      const current = await visible(actorUserId, input.mainAgentId, subAgentId);
      if (current.status !== "ok") {
        return current;
      }
      if (!current.value.canEdit) {
        return { status: "conflict", reason: "pending_review" };
      }
      const item = current.value.checklist.items.find((entry) => entry.kind === "REGISTRATION" && entry.code === input.registrationType);
      if (!item) {
        return { status: "invalid", reason: current.value.checklist.outcome === "ready" ? "not_applicable" : "configuration_needed" };
      }
      const country = current.value.draft.countryCode;
      if (!country) {
        return { status: "invalid", reason: "setup_required" };
      }
      try {
        await prisma.$executeRaw(Prisma.sql`
          INSERT INTO app.organization_registrations (
            main_agent_id, sub_agent_id, registration_type, issuing_authority, jurisdiction_country,
            jurisdiction_region, identifier, issued_on, expires_on, lifecycle, created_by
          ) VALUES (
            ${input.mainAgentId}::uuid,
            ${subAgentId}::uuid,
            ${input.registrationType},
            ${input.issuingAuthority},
            ${country},
            ${blank(current.value.draft.region)},
            ${input.identifier},
            ${blank(input.issuedOn)}::date,
            ${blank(input.expiresOn)}::date,
            'DRAFT',
            ${actorUserId}::uuid
          )
        `);
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_registration" };
      }
      return visible(actorUserId, input.mainAgentId, subAgentId);
    },

    async openUpload(actorUserId, input) {
      const subAgentId = input.subAgentId ?? null;
      const current = await visible(actorUserId, input.mainAgentId, subAgentId);
      if (current.status !== "ok") {
        return current;
      }
      if (current.value.checklist.noDocumentsRequired) {
        return { status: "invalid", reason: "not_applicable" };
      }
      if (!current.value.canEdit) {
        return { status: "conflict", reason: "pending_review" };
      }
      const item = current.value.checklist.items.find((entry) => entry.kind === "DOCUMENT" && entry.code === input.documentCode);
      if (!item) {
        return { status: "invalid", reason: current.value.checklist.outcome === "ready" ? "not_applicable" : "configuration_needed" };
      }
      const uploadToken = randomBytes(32).toString("hex");
      try {
        const rows = await prisma.$queryRaw<Array<{ result: { documentId?: string; expiresAt?: string } | string }>>(Prisma.sql`
          SELECT app.agent_document_open_upload(
            ${actorUserId}::uuid,
            ${input.mainAgentId}::uuid,
            ${subAgentId}::uuid,
            ${input.registrationId ?? null}::uuid,
            ${input.documentCode},
            ${input.fileName},
            ${input.contentType},
            ${input.byteSize}::bigint,
            ${input.previousDocumentId ?? null}::uuid,
            ${tokenHash(uploadToken)}
          ) AS result
        `);
        const opened = typeof rows[0]?.result === "string" ? JSON.parse(rows[0].result) as { documentId?: string; expiresAt?: string } : rows[0]?.result;
        if (!opened?.documentId) {
          return { status: "invalid", reason: "invalid_document" };
        }
        await audit(input.mainAgentId, actorUserId, input.previousDocumentId ? "agent_document.replaced" : "agent_document.uploaded", opened.documentId);
        return {
          status: "ok",
          value: { documentId: opened.documentId, uploadToken, expiresAt: opened.expiresAt ?? "" },
        };
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_document" };
      }
    },

    async finishUpload(actorUserId, input, effects) {
      const hash = tokenHash(input.token);
      try {
        return await prisma.$transaction(async (tx) => {
          const grants = await tx.$queryRaw<Array<{ document_id: string; byte_size: bigint; content_type: string; object_key: string }>>(Prisma.sql`
            SELECT d.id AS document_id, d.byte_size, d.content_type, d.object_key
            FROM app.agent_document_upload_grants g
            JOIN app.agent_documents d ON d.id = g.document_id
            WHERE btrim(g.token_hash) = ${hash}
              AND g.actor_user_id = ${actorUserId}::uuid
              AND g.used_at IS NULL
              AND g.expires_at > clock_timestamp()
            FOR UPDATE OF g
          `);
          const grant = grants[0];
          if (!grant) {
            return { status: "not_found" as const };
          }
          if (Number(grant.byte_size) !== input.bytes.length) {
            return { status: "invalid" as const, reason: "invalid_document" };
          }
          const declared = grant.content_type.trim();
          await effects.writeQuarantine(grant.object_key, input.bytes, declared);
          const sha = createHash("sha256").update(input.bytes).digest("hex");
          await tx.$queryRaw(Prisma.sql`
            SELECT app.agent_document_store_bytes(${actorUserId}::uuid, ${hash}, ${sha}, ${input.bytes.length}::bigint)
          `);
          const outcome = input.detectedType === declared ? await effects.scan() : "rejected";
          if (outcome === "clean") {
            await effects.promote(grant.object_key, input.bytes, declared);
          }
          const applied = outcome === "clean" || outcome === "rejected" ? outcome : "unavailable";
          const scanned = await tx.$queryRaw<Array<{ result: { scanStatus?: string } | string }>>(Prisma.sql`
            SELECT app.agent_document_apply_scan(${grant.document_id}::uuid, ${applied}) AS result
          `);
          const parsed = typeof scanned[0]?.result === "string" ? JSON.parse(scanned[0].result) as { scanStatus?: string } : scanned[0]?.result;
          return { status: "ok" as const, value: { documentId: grant.document_id, scanStatus: parsed?.scanStatus ?? applied } };
        });
      } catch (error) {
        return failure(error) ?? { status: "invalid", reason: "invalid_document" };
      }
    },

    async readFile(actorUserId, documentId, readFinal) {
      try {
        const rows = await prisma.$queryRaw<Array<{ result: { contentType?: string; objectKey?: string } | string }>>(Prisma.sql`
          SELECT app.agent_document_read_gate(${actorUserId}::uuid, ${documentId}::uuid) AS result
        `);
        const opened = typeof rows[0]?.result === "string"
          ? JSON.parse(rows[0].result) as { contentType?: string; objectKey?: string }
          : rows[0]?.result;
        if (!opened?.objectKey || !opened.contentType) {
          return { status: "not_found" };
        }
        const bytes = await readFinal(opened.objectKey);
        if (!bytes) {
          return { status: "not_found" };
        }
        return { status: "ok", value: { contentType: opened.contentType, bytes } };
      } catch (error) {
        return failure(error) ?? { status: "not_found" };
      }
    },

    async grantReviewer(actorUserId, mainAgentId, reviewerUserId) {
      const rows = await prisma.$queryRaw<Array<{ allowed: boolean }>>(Prisma.sql`
        SELECT EXISTS (
          SELECT 1 FROM app.platform_grants g
          JOIN app.app_users u ON u.id = g.app_user_id
          WHERE g.app_user_id = ${actorUserId}::uuid AND g.role = 'PLATFORM_ADMIN' AND u.disabled_at IS NULL
        ) AS allowed
      `);
      if (rows[0]?.allowed !== true) {
        return { status: "forbidden" };
      }
      const created = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        INSERT INTO app.agent_legal_review_grants (main_agent_id, app_user_id, created_by)
        VALUES (${mainAgentId}::uuid, ${reviewerUserId}::uuid, ${actorUserId}::uuid)
        RETURNING id
      `);
      const id = created[0]?.id;
      return id ? { status: "ok", value: { id } } : { status: "invalid", reason: "invalid_profile" };
    },
  };
}
