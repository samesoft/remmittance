import { createHash } from "node:crypto";
import {
  agentImportRetentionDays,
  importAuditMetadata,
  type AgentImportPayload,
  type AgentImportPreviewRow,
  type AgentImportResult,
  type AgentImportTotals,
  type AgentTemplateKind,
  type ClassifiedImportRow,
  type PublishedRequirementVersion,
} from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";

export type AgentImportContext = {
  destinationName: string;
  active: boolean;
  existingCodes: string[];
  parentIdentifiers: string[];
  versions: PublishedRequirementVersion[];
};

export type AgentImportSave = {
  id: string;
  kind: AgentTemplateKind;
  mainAgentId: string | null;
  actorUserId: string;
  destinationName: string;
  uploadBytes: Buffer;
  totals: AgentImportTotals;
  rows: ClassifiedImportRow[];
};

export type AgentImportOutcome =
  | { status: "ok"; value: AgentImportResult }
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "inactive" };

export type AgentImportRepository = {
  purgeExpired(): Promise<void>;
  context(input: { kind: AgentTemplateKind; mainAgentId: string | null; codes: string[] }): Promise<AgentImportContext | null>;
  save(batch: AgentImportSave): Promise<void>;
  commit(input: { batchId: string; actorUserId: string; kind: AgentTemplateKind; mainAgentId: string | null }): Promise<AgentImportOutcome>;
  report(input: { batchId: string; kind: AgentTemplateKind; mainAgentId: string | null }): Promise<AgentImportPreviewRow[] | null>;
};

export type StoredBatch = {
  id: string;
  kind: AgentTemplateKind;
  mainAgentId: string | null;
  destinationName: string;
  status: "VALIDATED" | "COMMITTED";
  retainUntil: Date;
  rows: ClassifiedImportRow[];
  result: AgentImportResult | null;
};

export type ImportCommitTx = {
  lockBatch(batchId: string): Promise<StoredBatch | null>;
  lockDestination(mainAgentId: string | null): Promise<{ name: string; active: boolean } | null>;
  deleteBatch(batchId: string): Promise<void>;
  insertDraft(
    kind: AgentTemplateKind,
    mainAgentId: string | null,
    actorUserId: string,
    payload: AgentImportPayload,
  ): Promise<{ id: string; mainAgentId: string } | "duplicate" | "rejected">;
  markCommitted(batchId: string, destinationName: string, rows: AgentImportPreviewRow[]): Promise<void>;
  audit(input: {
    batchId: string;
    kind: AgentTemplateKind;
    actorUserId: string;
    workspaceId: string | null;
    created: Array<{ id: string; mainAgentId: string }>;
  }): Promise<void>;
};

type QueryClient = PrismaClient | Prisma.TransactionClient;

export function createAgentImport(prisma: PrismaClient): AgentImportRepository {
  return {
    async purgeExpired() {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM app.agent_import_batches WHERE retain_until <= CURRENT_TIMESTAMP
      `);
    },

    async context(input) {
      if (input.kind === "sub-agent") {
        if (!input.mainAgentId) {
          return null;
        }
        const destination = await prisma.$queryRaw<Array<{ name: string; status: string }>>(Prisma.sql`
          SELECT COALESCE(NULLIF(btrim(legal_name), ''), name) AS name, status::text AS status
          FROM app.main_agents
          WHERE id = ${input.mainAgentId}::uuid
        `);
        const row = destination[0];
        if (!row) {
          return null;
        }
        return {
          destinationName: row.name,
          active: row.status === "ACTIVE",
          existingCodes: await codesFor(prisma, "sub-agent", input.mainAgentId, input.codes),
          parentIdentifiers: await parentIdentifiers(prisma, input.mainAgentId),
          versions: await publishedVersions(prisma),
        };
      }
      const company = await prisma.$queryRaw<Array<{ legal_name: string }>>(Prisma.sql`
        SELECT legal_name FROM app.platform_companies ORDER BY created_at LIMIT 1
      `);
      return {
        destinationName: company[0]?.legal_name ?? "Platform",
        active: true,
        existingCodes: await codesFor(prisma, "main-agent", null, input.codes),
        parentIdentifiers: [],
        versions: await publishedVersions(prisma),
      };
    },

    async save(batch) {
      const retainUntil = new Date(Date.now() + agentImportRetentionDays * 24 * 60 * 60 * 1000);
      const sha = createHash("sha256").update(batch.uploadBytes).digest("hex");
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO app.agent_import_batches (
            id, kind, main_agent_id, actor_user_id, destination_name, status, upload_sha256, upload_bytes,
            ready_count, warning_count, blocked_count, skipped_count, retain_until
          ) VALUES (
            ${batch.id}::uuid,
            ${batch.kind},
            ${batch.mainAgentId}::uuid,
            ${batch.actorUserId}::uuid,
            ${batch.destinationName},
            'VALIDATED',
            ${sha},
            ${batch.uploadBytes},
            ${batch.totals.ready},
            ${batch.totals.warning},
            ${batch.totals.blocked},
            ${batch.totals.skipped},
            ${retainUntil}
          )
        `);
        for (const row of batch.rows) {
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO app.agent_import_rows (batch_id, excel_row, sheet, code, business_name, status, issues, payload)
            VALUES (
              ${batch.id}::uuid,
              ${row.excelRow},
              ${row.sheet},
              ${row.code},
              ${row.businessName},
              ${row.status},
              ${JSON.stringify(row.issues)}::jsonb,
              ${row.payload ? JSON.stringify(row.payload) : null}::jsonb
            )
          `);
        }
      });
    },

    commit(input) {
      return prisma.$transaction((tx) => runImportCommit(sqlCommitTx(tx), input), { timeout: 60_000 });
    },

    async report(input) {
      const rows = await prisma.$queryRaw<Array<{
        excel_row: number;
        sheet: "Agents" | "Registrations";
        code: string;
        business_name: string;
        status: AgentImportPreviewRow["status"];
        issues: string[];
        created_agent_id: string | null;
      }>>(Prisma.sql`
        SELECT r.excel_row, r.sheet, r.code, r.business_name, r.status, r.issues, r.created_agent_id
        FROM app.agent_import_rows r
        JOIN app.agent_import_batches b ON b.id = r.batch_id
        WHERE b.id = ${input.batchId}::uuid
          AND b.kind = ${input.kind}
          AND b.main_agent_id IS NOT DISTINCT FROM ${input.mainAgentId}::uuid
          AND b.retain_until > CURRENT_TIMESTAMP
        ORDER BY r.sheet, r.excel_row
      `);
      if (rows.length === 0) {
        const batch = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM app.agent_import_batches
          WHERE id = ${input.batchId}::uuid
            AND kind = ${input.kind}
            AND main_agent_id IS NOT DISTINCT FROM ${input.mainAgentId}::uuid
            AND retain_until > CURRENT_TIMESTAMP
        `);
        return batch[0] ? [] : null;
      }
      return rows.map((row) => ({
        excelRow: row.excel_row,
        sheet: row.sheet,
        code: row.code,
        businessName: row.business_name,
        status: row.status,
        issues: row.issues ?? [],
        ...(row.created_agent_id ? { agentId: row.created_agent_id } : {}),
      }));
    },
  };
}

export async function runImportCommit(
  tx: ImportCommitTx,
  input: { batchId: string; actorUserId: string; kind: AgentTemplateKind; mainAgentId: string | null },
): Promise<AgentImportOutcome> {
  const batch = await tx.lockBatch(input.batchId);
  if (!batch || batch.kind !== input.kind || (batch.mainAgentId ?? null) !== (input.mainAgentId ?? null)) {
    return { status: "not_found" };
  }
  if (batch.retainUntil.getTime() <= Date.now()) {
    await tx.deleteBatch(batch.id);
    return { status: "expired" };
  }
  if (batch.status === "COMMITTED" && batch.result) {
    return { status: "ok", value: batch.result };
  }
  const destination = await tx.lockDestination(batch.mainAgentId);
  if (!destination) {
    return { status: "not_found" };
  }
  if (!destination.active) {
    return { status: "inactive" };
  }
  const rows: AgentImportPreviewRow[] = [];
  const created: Array<{ id: string; mainAgentId: string }> = [];
  for (const row of batch.rows) {
    if ((row.status !== "ready" && row.status !== "warning") || !row.payload) {
      const status = row.status === "ready" || row.status === "warning" ? "blocked" : row.status;
      const issues = status === "blocked" && row.issues.length === 0 ? ["This row could not be imported."] : row.issues;
      rows.push({ ...publicRow(row, status), issues });
      continue;
    }
    const inserted = await tx.insertDraft(batch.kind, batch.mainAgentId, input.actorUserId, row.payload);
    if (inserted === "duplicate") {
      rows.push({ ...publicRow(row, "blocked"), issues: ["This code is already used. Import does not change an existing agent."] });
      continue;
    }
    if (inserted === "rejected") {
      rows.push({ ...publicRow(row, "blocked"), issues: ["This registration could not be saved. The row was not imported."] });
      continue;
    }
    created.push(inserted);
    rows.push({ ...publicRow(row, "imported"), agentId: inserted.id });
  }
  const result: AgentImportResult = {
    batchId: batch.id,
    destinationName: destination.name,
    imported: created.length,
    blocked: rows.filter((row) => row.status === "blocked").length,
    rows,
  };
  await tx.markCommitted(batch.id, destination.name, rows);
  await tx.audit({
    batchId: batch.id,
    kind: batch.kind,
    actorUserId: input.actorUserId,
    workspaceId: batch.mainAgentId,
    created,
  });
  return { status: "ok", value: result };
}

function publicRow(row: ClassifiedImportRow, status: AgentImportPreviewRow["status"]): AgentImportPreviewRow {
  return {
    excelRow: row.excelRow,
    sheet: row.sheet,
    code: row.code,
    businessName: row.businessName,
    status,
    issues: status === row.status ? row.issues : row.issues,
  };
}

function sqlCommitTx(tx: Prisma.TransactionClient): ImportCommitTx {
  return {
    async lockBatch(batchId) {
      const batches = await tx.$queryRaw<Array<{
        id: string;
        kind: AgentTemplateKind;
        main_agent_id: string | null;
        destination_name: string;
        status: "VALIDATED" | "COMMITTED";
        retain_until: Date;
        result: AgentImportResult | null;
      }>>(Prisma.sql`
        SELECT id, kind, main_agent_id, destination_name, status, retain_until, result
        FROM app.agent_import_batches
        WHERE id = ${batchId}::uuid
        FOR UPDATE
      `);
      const batch = batches[0];
      if (!batch) {
        return null;
      }
      const rows = await tx.$queryRaw<Array<{
        excel_row: number;
        sheet: "Agents" | "Registrations";
        code: string;
        business_name: string;
        status: AgentImportPreviewRow["status"];
        issues: string[];
        payload: AgentImportPayload | null;
        created_agent_id: string | null;
      }>>(Prisma.sql`
        SELECT excel_row, sheet, code, business_name, status, issues, payload, created_agent_id
        FROM app.agent_import_rows
        WHERE batch_id = ${batchId}::uuid
        ORDER BY sheet, excel_row
        FOR UPDATE
      `);
      return {
        id: batch.id,
        kind: batch.kind,
        mainAgentId: batch.main_agent_id,
        destinationName: batch.destination_name,
        status: batch.status,
        retainUntil: new Date(batch.retain_until),
        result: batch.result,
        rows: rows.map((row) => ({
          excelRow: row.excel_row,
          sheet: row.sheet,
          code: row.code,
          businessName: row.business_name,
          status: row.status,
          issues: row.issues ?? [],
          payload: row.payload,
          ...(row.created_agent_id ? { agentId: row.created_agent_id } : {}),
        })),
      };
    },

    async lockDestination(mainAgentId) {
      if (!mainAgentId) {
        const company = await tx.$queryRaw<Array<{ legal_name: string }>>(Prisma.sql`
          SELECT legal_name FROM app.platform_companies ORDER BY created_at LIMIT 1
        `);
        return { name: company[0]?.legal_name ?? "Platform", active: true };
      }
      const rows = await tx.$queryRaw<Array<{ name: string; status: string }>>(Prisma.sql`
        SELECT COALESCE(NULLIF(btrim(legal_name), ''), name) AS name, status::text AS status
        FROM app.main_agents
        WHERE id = ${mainAgentId}::uuid
        FOR UPDATE
      `);
      const row = rows[0];
      return row ? { name: row.name, active: row.status === "ACTIVE" } : null;
    },

    async deleteBatch(batchId) {
      await tx.$executeRaw(Prisma.sql`DELETE FROM app.agent_import_batches WHERE id = ${batchId}::uuid`);
    },

    async insertDraft(kind, mainAgentId, actorUserId, payload) {
      if (kind === "sub-agent" && payload.legalRelationship === "BRANCH_OF_MAIN_AGENT" && mainAgentId) {
        for (const registration of payload.registrations) {
          const clash = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT id FROM app.organization_registrations
            WHERE main_agent_id = ${mainAgentId}::uuid
              AND sub_agent_id IS NULL
              AND identifier = ${registration.identifier}
            LIMIT 1
          `);
          if (clash[0]) {
            return "rejected";
          }
        }
      }
      const company = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM app.platform_companies ORDER BY created_at LIMIT 1
      `);
      const created = kind === "main-agent"
        ? await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            INSERT INTO app.main_agents (
              code, name, legal_name, trading_name, email, phone, address_line1, address_line2,
              locality, region, postal_code, country_code, status, platform_company_id, created_by
            ) VALUES (
              ${payload.code},
              ${payload.tradingName ?? payload.legalName ?? payload.businessName},
              ${payload.legalName},
              ${payload.tradingName},
              ${payload.email},
              ${payload.phone},
              ${payload.addressLine1},
              ${payload.addressLine2},
              ${payload.locality},
              ${payload.region},
              ${payload.postalCode},
              ${payload.countryCode},
              'DRAFT'::"app"."organization_status",
              ${company[0]?.id ?? null}::uuid,
              ${actorUserId}::uuid
            )
            ON CONFLICT (code) DO NOTHING
            RETURNING id::text AS id
          `)
        : await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            INSERT INTO app.sub_agents (
              main_agent_id, code, name, legal_name, legal_relationship, email, phone,
              address_line1, address_line2, locality, region, postal_code, country_code, status, created_by
            ) VALUES (
              ${mainAgentId}::uuid,
              ${payload.code},
              ${payload.outletName ?? payload.businessName},
              ${payload.legalRelationship === "SEPARATELY_REGISTERED_SUB_AGENT" ? payload.legalName : null},
              ${payload.legalRelationship},
              ${payload.email},
              ${payload.phone},
              ${payload.addressLine1},
              ${payload.addressLine2},
              ${payload.locality},
              ${payload.region},
              ${payload.postalCode},
              ${payload.countryCode},
              'DRAFT'::"app"."organization_status",
              ${actorUserId}::uuid
            )
            ON CONFLICT (main_agent_id, code) DO NOTHING
            RETURNING id::text AS id
          `);
      const id = created[0]?.id;
      if (!id) {
        return "duplicate";
      }
      const tenantId = kind === "main-agent" ? id : mainAgentId;
      if (!tenantId) {
        return "rejected";
      }
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO app.agent_legal_cases (
          main_agent_id, sub_agent_id, status, draft_legal_name, draft_trading_name, draft_outlet_name,
          draft_legal_relationship, draft_email, draft_phone, draft_address_line1, draft_address_line2,
          draft_locality, draft_region, draft_postal_code, draft_country_code
        ) VALUES (
          ${tenantId}::uuid,
          ${kind === "sub-agent" ? id : null}::uuid,
          'DRAFT',
          ${payload.legalName},
          ${payload.tradingName},
          ${payload.outletName},
          ${payload.legalRelationship},
          ${payload.email},
          ${payload.phone},
          ${payload.addressLine1},
          ${payload.addressLine2},
          ${payload.locality},
          ${payload.region},
          ${payload.postalCode},
          ${payload.countryCode}
        )
      `);
      for (const registration of payload.registrations) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO app.organization_registrations (
            main_agent_id, sub_agent_id, registration_type, issuing_authority, jurisdiction_country,
            jurisdiction_region, identifier, issued_on, expires_on, verification_status, lifecycle, created_by
          ) VALUES (
            ${tenantId}::uuid,
            ${kind === "sub-agent" ? id : null}::uuid,
            ${registration.registrationType},
            ${registration.issuingAuthority},
            ${registration.jurisdictionCountry},
            ${registration.jurisdictionRegion},
            ${registration.identifier},
            ${registration.issuedOn}::date,
            ${registration.expiresOn}::date,
            'UNVERIFIED',
            'DRAFT',
            ${actorUserId}::uuid
          )
        `);
      }
      return { id, mainAgentId: tenantId };
    },

    async markCommitted(batchId, destinationName, rows) {
      for (const row of rows) {
        await tx.$executeRaw(Prisma.sql`
          UPDATE app.agent_import_rows
          SET status = ${row.status},
              issues = ${JSON.stringify(row.issues)}::jsonb,
              payload = NULL,
              created_agent_id = ${row.agentId ?? null}::uuid
          WHERE batch_id = ${batchId}::uuid
            AND sheet = ${row.sheet}
            AND excel_row = ${row.excelRow}
        `);
      }
      await tx.$executeRaw(Prisma.sql`
        UPDATE app.agent_import_batches
        SET status = 'COMMITTED',
            destination_name = ${destinationName},
            result = ${JSON.stringify({ batchId, destinationName, imported: rows.filter((row) => row.status === "imported").length, blocked: rows.filter((row) => row.status === "blocked").length, rows })}::jsonb,
            upload_bytes = NULL,
            committed_at = CURRENT_TIMESTAMP
        WHERE id = ${batchId}::uuid
      `);
    },

    async audit(input) {
      const metadata = importAuditMetadata(input.batchId, input.kind, input.created.length);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
        VALUES (
          ${input.workspaceId}::uuid,
          ${input.actorUserId}::uuid,
          'agent_import.committed',
          'agent_import_batch',
          ${input.batchId}::uuid,
          ${JSON.stringify(metadata)}::jsonb
        )
      `);
      for (const created of input.created) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
          VALUES (
            ${created.mainAgentId}::uuid,
            ${input.actorUserId}::uuid,
            'agent_import.created',
            ${input.kind === "main-agent" ? "main_agent" : "sub_agent"},
            ${created.id}::uuid,
            ${JSON.stringify({ batchId: input.batchId })}::jsonb
          )
        `);
      }
    },
  };
}

async function codesFor(prisma: QueryClient, kind: AgentTemplateKind, mainAgentId: string | null, codes: string[]): Promise<string[]> {
  if (codes.length === 0) {
    return [];
  }
  const list = Prisma.join(codes.map((code) => Prisma.sql`${code}`));
  const rows = kind === "main-agent"
    ? await prisma.$queryRaw<Array<{ code: string }>>(Prisma.sql`SELECT code FROM app.main_agents WHERE code IN (${list})`)
    : await prisma.$queryRaw<Array<{ code: string }>>(Prisma.sql`
        SELECT code FROM app.sub_agents WHERE main_agent_id = ${mainAgentId}::uuid AND code IN (${list})
      `);
  return rows.map((row) => row.code);
}

async function parentIdentifiers(prisma: QueryClient, mainAgentId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ identifier: string }>>(Prisma.sql`
    SELECT identifier FROM app.organization_registrations
    WHERE main_agent_id = ${mainAgentId}::uuid AND sub_agent_id IS NULL
  `);
  return rows.map((row) => row.identifier);
}

async function publishedVersions(prisma: QueryClient): Promise<PublishedRequirementVersion[]> {
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    version_number: number;
    country: string | null;
    region: string | null;
    basis: PublishedRequirementVersion["basis"];
    entity: PublishedRequirementVersion["entityType"];
    relationship: PublishedRequirementVersion["legalRelationship"];
    no_documents: boolean;
    kind: PublishedRequirementVersion["items"][number]["kind"] | null;
    code: string | null;
    requirement: PublishedRequirementVersion["items"][number]["requirement"] | null;
  }>>(Prisma.sql`
    SELECT v.id, v.version_number, btrim(v.jurisdiction_country) AS country, v.jurisdiction_region AS region,
           v.jurisdiction_basis AS basis, v.entity_type AS entity, v.legal_relationship AS relationship,
           v.no_documents_required AS no_documents, i.item_kind AS kind, i.item_code AS code, i.requirement
    FROM app.agent_requirement_versions v
    LEFT JOIN app.agent_requirement_items i ON i.version_id = v.id
    WHERE v.status = 'PUBLISHED'
  `);
  const grouped = new Map<string, PublishedRequirementVersion>();
  for (const row of rows) {
    const current = grouped.get(row.id) ?? {
      id: row.id,
      versionNumber: row.version_number,
      countryCode: row.country ?? "",
      region: row.region,
      basis: row.basis,
      entityType: row.entity,
      legalRelationship: row.relationship,
      noDocumentsRequired: row.no_documents,
      items: [],
    };
    if (row.kind && row.code && row.requirement) {
      current.items.push({ kind: row.kind, code: row.code, requirement: row.requirement });
    }
    grouped.set(row.id, current);
  }
  return [...grouped.values()];
}
