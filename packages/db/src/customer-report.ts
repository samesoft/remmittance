import { isSelectableCountryCode } from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { mapFinanceError } from "./finance";

const pageSize = 50;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CustomerReportSummary = {
  total: number;
  countries: Array<{ country: string | null; count: number }>;
};

export type CustomerReportRow = {
  id: string;
  reference: string;
  givenName: string;
  middleName: string | null;
  familyName: string;
  country: string | null;
  mobile: string | null;
  agentName: string;
  documentUploaded: boolean;
};

export type CustomerProfileEdit = {
  givenName: string;
  middleName: string | null;
  familyName: string;
  residenceCountry: string;
};

export type CustomerReportPage = {
  customers: CustomerReportRow[];
  nextCursor: string | null;
};

export type CustomerDocumentSummary = {
  id: string;
  documentType: string;
  issuingCountry: string;
  issueDate: string | null;
  expiryDate: string | null;
  maskedNumber: string | null;
  scanStatus: string;
  reviewStatus: string;
  recordedLegalName: string | null;
  singleNameReview: boolean;
  previousDocumentId: string | null;
  isActive: boolean;
  createdAt: string;
};

export type CustomerDocumentList = {
  documents: CustomerDocumentSummary[];
};

export type CustomerReportResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "invalid"; field: string };

type NameCursor = { kind: "name"; family: string; given: string; id: string };
type MobileCursor = { kind: "mobile"; mobile: string; id: string };

export type PreparedCustomerReport = {
  country: string | null;
  name: { kind: "none" } | { kind: "either"; prefix: string } | { kind: "both"; given: string; family: string };
  mobilePrefix: string | null;
  missingDocument: boolean;
  cursor: NameCursor | MobileCursor | null;
};

export type CustomerReportRepository = {
  summary(actorUserId: string): Promise<CustomerReportResult<CustomerReportSummary>>;
  list(
    actorUserId: string,
    input: { country?: string; name?: string; mobile?: string; cursor?: string; missing?: string },
  ): Promise<CustomerReportResult<CustomerReportPage>>;
  update(actorUserId: string, customerId: string, input: CustomerProfileEdit): Promise<CustomerReportResult<CustomerReportRow>>;
  documents(actorUserId: string, customerId: string): Promise<CustomerReportResult<CustomerDocumentList>>;
};

export function prepareCustomerReport(input: {
  country?: string;
  name?: string;
  mobile?: string;
  cursor?: string;
  missing?: string;
}): CustomerReportResult<PreparedCustomerReport> {
  const country = input.country?.trim().toUpperCase() ?? "";
  if (country && !/^[A-Z]{2}$/.test(country)) {
    return { status: "invalid", field: "country" };
  }
  const name = prepareName(input.name ?? "");
  if (name.status !== "ok") {
    return name;
  }
  const mobile = prepareMobile(input.mobile ?? "");
  if (mobile.status !== "ok") {
    return mobile;
  }
  const missing = input.missing?.trim() ?? "";
  if (missing && missing !== "1") {
    return { status: "invalid", field: "missing" };
  }
  const cursor = decodeCursor(input.cursor ?? "");
  if (cursor.status !== "ok") {
    return cursor;
  }
  if (cursor.value && mobile.value && cursor.value.kind !== "mobile") {
    return { status: "invalid", field: "cursor" };
  }
  if (cursor.value && !mobile.value && cursor.value.kind !== "name") {
    return { status: "invalid", field: "cursor" };
  }
  return {
    status: "ok",
    value: {
      country: country || null,
      name: name.value,
      mobilePrefix: mobile.value,
      missingDocument: missing === "1",
      cursor: cursor.value,
    },
  };
}

export function createCustomerReport(prisma: PrismaClient): CustomerReportRepository {
  return {
    async summary(actorUserId) {
      if (!(await canReadCustomerReport(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rows = await prisma.$queryRaw<Array<{ country: string | null; total: string }>>`
        SELECT residence_country AS country, count(*)::text AS total
        FROM app.customers
        GROUP BY residence_country
      `;
      const countries = rows
        .map((row) => ({
          country: row.country?.trim() || null,
          count: Number(row.total),
        }))
        .sort((left, right) => right.count - left.count || (left.country ?? "").localeCompare(right.country ?? ""));
      return {
        status: "ok",
        value: {
          total: countries.reduce((sum, row) => sum + row.count, 0),
          countries,
        },
      };
    },

    async update(actorUserId, customerId, input) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const prepared = prepareCustomerEdit(input);
      if (prepared.status !== "ok") {
        return prepared;
      }
      const existing = await prisma.customer.findUnique({
        where: { id: customerId },
        select: {
          id: true,
          mainAgentId: true,
          customerReference: true,
          givenName: true,
          middleName: true,
          familyName: true,
          residenceCountry: true,
        },
      });
      if (!existing) {
        return { status: "not_found" };
      }
      const listed = await prisma.$queryRaw<Array<{ code: string }>>(Prisma.sql`
        SELECT btrim(code) AS code
        FROM app.country_catalog
        WHERE btrim(code) = ${prepared.value.residenceCountry}
        LIMIT 1
      `);
      if (!listed[0]) {
        return { status: "invalid", field: "residenceCountry" };
      }
      const saved = await prisma.$transaction(async (tx) => {
        const row = await tx.customer.update({
          where: { id: existing.id },
          data: {
            givenName: prepared.value.givenName,
            middleName: prepared.value.middleName,
            familyName: prepared.value.familyName,
            residenceCountry: prepared.value.residenceCountry,
          },
          select: { id: true, customerReference: true, givenName: true, middleName: true, familyName: true, residenceCountry: true },
        });
        await tx.auditEvent.create({
          data: {
            mainAgentId: existing.mainAgentId,
            actorUserId,
            action: "customer_profile_edit",
            entityType: "customer",
            entityId: existing.id,
            metadata: {
              reference: existing.customerReference,
              before: {
                givenName: existing.givenName,
                middleName: existing.middleName,
                familyName: existing.familyName,
                residenceCountry: existing.residenceCountry?.trim() || null,
              },
              after: prepared.value,
            },
          },
        });
        return row;
      });
      const contact = await prisma.customerMobileAssignment.findFirst({
        where: { customerId: existing.id, mainAgentId: existing.mainAgentId, endedAt: null, isActiveContact: true },
        select: { e164: true },
      });
      const agent = await prisma.mainAgent.findUnique({ where: { id: existing.mainAgentId }, select: { name: true } });
      const uploaded = await prisma.customerDocument.findFirst({
        where: { customerId: existing.id, bytesReceived: true },
        select: { id: true },
      });
      return {
        status: "ok",
        value: {
          id: saved.id,
          reference: saved.customerReference,
          givenName: saved.givenName,
          middleName: saved.middleName,
          familyName: saved.familyName,
          country: saved.residenceCountry?.trim() || null,
          mobile: contact?.e164 ?? null,
          agentName: agent?.name ?? "",
          documentUploaded: uploaded !== null,
        },
      };
    },

    async documents(actorUserId, customerId) {
      if (!uuidPattern.test(customerId)) {
        return { status: "invalid", field: "customerId" };
      }
      if (!(await canReadCustomerReport(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>`
          SELECT app.platform_customer_documents(${actorUserId}::uuid, ${customerId}::uuid) AS result
        `;
        const raw = rows[0]?.result;
        const parsed = typeof raw === "string" ? JSON.parse(raw) as unknown : raw;
        return { status: "ok", value: { documents: presentCustomerDocuments(parsed) } };
      } catch (error) {
        const mapped = mapFinanceError(error);
        if (mapped?.status === "forbidden" || mapped?.status === "not_found") {
          return { status: mapped.status };
        }
        if (mapped) {
          return { status: "invalid", field: "customerId" };
        }
        throw error;
      }
    },

    async list(actorUserId, input) {
      if (!(await canReadCustomerReport(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const prepared = prepareCustomerReport(input);
      if (prepared.status !== "ok") {
        return prepared;
      }
      const rows = prepared.value.mobilePrefix
        ? await listByMobile(prisma, prepared.value)
        : await listByName(prisma, prepared.value);
      const page = rows.slice(0, pageSize);
      const last = page[page.length - 1];
      return {
        status: "ok",
        value: {
          customers: page.map(presentRow),
          nextCursor: rows.length > pageSize && last ? encodeCursor(prepared.value.mobilePrefix, last) : null,
        },
      };
    },
  };
}

async function listByName(prisma: PrismaClient, query: PreparedCustomerReport): Promise<RawRow[]> {
  const filters = [Prisma.sql`TRUE`];
  if (query.country) {
    filters.push(Prisma.sql`c.residence_country = ${query.country}`);
  }
  if (query.name.kind === "either") {
    const prefix = likePrefix(query.name.prefix);
    filters.push(Prisma.sql`(lower(c.family_name) LIKE ${prefix} ESCAPE '\\' OR lower(c.given_name) LIKE ${prefix} ESCAPE '\\')`);
  }
  if (query.name.kind === "both") {
    filters.push(Prisma.sql`lower(c.given_name) LIKE ${likePrefix(query.name.given)} ESCAPE '\\'`);
    filters.push(Prisma.sql`lower(c.family_name) LIKE ${likePrefix(query.name.family)} ESCAPE '\\'`);
  }
  if (query.cursor?.kind === "name") {
    filters.push(Prisma.sql`(lower(c.family_name), lower(c.given_name), c.id) > (${query.cursor.family}, ${query.cursor.given}, ${query.cursor.id}::uuid)`);
  }
  if (query.missingDocument) {
    filters.push(missingDocumentSql);
  }
  return prisma.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT
      c.id::text AS id,
      c.customer_reference AS reference,
      c.given_name AS given_name,
      c.middle_name AS middle_name,
      c.family_name AS family_name,
      btrim(c.residence_country) AS country,
      m.e164 AS mobile,
      a.name AS agent_name,
      EXISTS (
        SELECT 1
        FROM app.customer_documents d
        WHERE d.customer_id = c.id
          AND d.main_agent_id = c.main_agent_id
          AND d.is_active
      ) AS document_uploaded
    FROM app.customers c
    JOIN app.main_agents a ON a.id = c.main_agent_id
    LEFT JOIN LATERAL (
      SELECT e164
      FROM app.customer_mobile_assignments
      WHERE customer_id = c.id
        AND main_agent_id = c.main_agent_id
        AND ended_at IS NULL
        AND is_active_contact
      LIMIT 1
    ) m ON TRUE
    WHERE ${Prisma.join(filters, " AND ")}
    ORDER BY lower(c.family_name), lower(c.given_name), c.id
    LIMIT ${pageSize + 1}
  `);
}

async function listByMobile(prisma: PrismaClient, query: PreparedCustomerReport): Promise<RawRow[]> {
  const filters = [
    Prisma.sql`m.ended_at IS NULL`,
    Prisma.sql`m.is_active_contact`,
    Prisma.sql`m.e164 LIKE ${query.mobilePrefix} ESCAPE '\\'`,
  ];
  if (query.country) {
    filters.push(Prisma.sql`c.residence_country = ${query.country}`);
  }
  if (query.name.kind === "either") {
    const prefix = likePrefix(query.name.prefix);
    filters.push(Prisma.sql`(lower(c.family_name) LIKE ${prefix} ESCAPE '\\' OR lower(c.given_name) LIKE ${prefix} ESCAPE '\\')`);
  }
  if (query.name.kind === "both") {
    filters.push(Prisma.sql`lower(c.given_name) LIKE ${likePrefix(query.name.given)} ESCAPE '\\'`);
    filters.push(Prisma.sql`lower(c.family_name) LIKE ${likePrefix(query.name.family)} ESCAPE '\\'`);
  }
  if (query.cursor?.kind === "mobile") {
    filters.push(Prisma.sql`(m.e164, c.id) > (${query.cursor.mobile}, ${query.cursor.id}::uuid)`);
  }
  if (query.missingDocument) {
    filters.push(missingDocumentSql);
  }
  return prisma.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT
      c.id::text AS id,
      c.customer_reference AS reference,
      c.given_name AS given_name,
      c.middle_name AS middle_name,
      c.family_name AS family_name,
      btrim(c.residence_country) AS country,
      m.e164 AS mobile,
      a.name AS agent_name,
      EXISTS (
        SELECT 1
        FROM app.customer_documents d
        WHERE d.customer_id = c.id
          AND d.main_agent_id = c.main_agent_id
          AND d.is_active
      ) AS document_uploaded
    FROM app.customer_mobile_assignments m
    JOIN app.customers c ON c.id = m.customer_id AND c.main_agent_id = m.main_agent_id
    JOIN app.main_agents a ON a.id = c.main_agent_id
    WHERE ${Prisma.join(filters, " AND ")}
    ORDER BY m.e164, c.id
    LIMIT ${pageSize + 1}
  `);
}

const missingDocumentSql = Prisma.sql`NOT EXISTS (
  SELECT 1
  FROM app.customer_documents d
  WHERE d.customer_id = c.id
    AND d.main_agent_id = c.main_agent_id
    AND d.is_active
)`;

type RawRow = {
  id: string;
  reference: string;
  given_name: string;
  middle_name: string | null;
  family_name: string;
  country: string | null;
  mobile: string | null;
  agent_name: string;
  document_uploaded: boolean;
};

const documentTypes = new Set(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"]);
const scanStatuses = new Set(["PENDING", "CLEAN", "REJECTED"]);
const reviewStatuses = new Set(["UNREVIEWED", "APPROVED", "REJECTED"]);

export function presentCustomerDocuments(value: unknown): CustomerDocumentSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const documents: CustomerDocumentSummary[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" && uuidPattern.test(row.id) ? row.id : "";
    const documentType = typeof row.documentType === "string" && documentTypes.has(row.documentType) ? row.documentType : "";
    const issuingCountry = typeof row.issuingCountry === "string" ? row.issuingCountry.trim().toUpperCase() : "";
    const scanStatus = typeof row.scanStatus === "string" && scanStatuses.has(row.scanStatus) ? row.scanStatus : "";
    const reviewStatus = typeof row.reviewStatus === "string" && reviewStatuses.has(row.reviewStatus) ? row.reviewStatus : "";
    if (!id || !documentType || !/^[A-Z]{2}$/.test(issuingCountry) || !scanStatus || !reviewStatus) {
      continue;
    }
    const previous = typeof row.previousDocumentId === "string" && uuidPattern.test(row.previousDocumentId)
      ? row.previousDocumentId
      : null;
    documents.push({
      id,
      documentType,
      issuingCountry,
      issueDate: dateOnly(row.issueDate),
      expiryDate: dateOnly(row.expiryDate),
      maskedNumber: maskedDocumentNumber(row.maskedNumber),
      scanStatus,
      reviewStatus,
      recordedLegalName: recordedName(row.recordedLegalName),
      singleNameReview: row.singleNameReview === true,
      previousDocumentId: previous,
      isActive: row.isActive === true,
      createdAt: timestamp(row.createdAt),
    });
  }
  return documents;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? null;
}

function maskedDocumentNumber(value: unknown): string | null {
  if (typeof value !== "string" || !/^····.{1,4}$/u.test(value)) {
    return null;
  }
  return value;
}

function recordedName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.normalize("NFC").trim();
  if (!trimmed || trimmed.length > 80 || !personName.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return "";
  }
  return value;
}

function presentRow(row: RawRow): CustomerReportRow {
  return {
    id: row.id,
    reference: row.reference,
    givenName: row.given_name,
    middleName: row.middle_name?.trim() || null,
    familyName: row.family_name,
    country: row.country?.trim() || null,
    mobile: row.mobile,
    agentName: row.agent_name,
    documentUploaded: row.document_uploaded === true,
  };
}

const personName = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;

export function prepareCustomerEdit(input: CustomerProfileEdit): CustomerReportResult<CustomerProfileEdit> {
  const givenName = cleanName(input.givenName);
  const familyName = cleanName(input.familyName);
  const middle = input.middleName?.trim() ?? "";
  const middleName = middle ? cleanName(middle) : null;
  if (!givenName) {
    return { status: "invalid", field: "givenName" };
  }
  if (middle && !middleName) {
    return { status: "invalid", field: "middleName" };
  }
  if (!familyName) {
    return { status: "invalid", field: "familyName" };
  }
  const residenceCountry = input.residenceCountry.trim().toUpperCase();
  if (!isSelectableCountryCode(residenceCountry)) {
    return { status: "invalid", field: "residenceCountry" };
  }
  return { status: "ok", value: { givenName, middleName, familyName, residenceCountry } };
}

function cleanName(value: string): string | null {
  const trimmed = value.normalize("NFC").trim();
  if (!trimmed || trimmed.length > 80 || !personName.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function encodeCursor(mobileSearch: string | null, row: RawRow): string {
  const payload = mobileSearch
    ? `m\n${row.mobile ?? ""}\n${row.id}`
    : `n\n${row.family_name.toLowerCase()}\n${row.given_name.toLowerCase()}\n${row.id}`;
  return Buffer.from(payload, "utf8").toString("base64url");
}

function prepareName(raw: string): CustomerReportResult<PreparedCustomerReport["name"]> {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) {
    return { status: "ok", value: { kind: "none" } };
  }
  if (cleaned.length > 80 || !/^[\p{L}][\p{L} '-]*$/u.test(cleaned)) {
    return { status: "invalid", field: "name" };
  }
  const words = cleaned.toLowerCase().split(" ");
  if (words.some((word) => word.length < 2)) {
    return { status: "invalid", field: "name" };
  }
  if (words.length === 1) {
    return { status: "ok", value: { kind: "either", prefix: words[0] ?? "" } };
  }
  return {
    status: "ok",
    value: { kind: "both", given: words[0] ?? "", family: words[words.length - 1] ?? "" },
  };
}

function prepareMobile(raw: string): CustomerReportResult<string | null> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { status: "ok", value: null };
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 15) {
    return { status: "invalid", field: "mobile" };
  }
  return { status: "ok", value: likePrefix(`+${digits}`) };
}

function decodeCursor(raw: string): CustomerReportResult<NameCursor | MobileCursor | null> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { status: "ok", value: null };
  }
  let text = "";
  try {
    text = Buffer.from(trimmed, "base64url").toString("utf8");
  } catch {
    return { status: "invalid", field: "cursor" };
  }
  const parts = text.split("\n");
  if (parts[0] === "n" && parts.length === 4 && parts[1] && parts[2] && uuidPattern.test(parts[3] ?? "")) {
    return { status: "ok", value: { kind: "name", family: parts[1], given: parts[2], id: parts[3] ?? "" } };
  }
  if (parts[0] === "m" && parts.length === 3 && parts[1]?.startsWith("+") && uuidPattern.test(parts[2] ?? "")) {
    return { status: "ok", value: { kind: "mobile", mobile: parts[1], id: parts[2] ?? "" } };
  }
  return { status: "invalid", field: "cursor" };
}

function likePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

async function isPlatformAdmin(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  return hasPlatformRole(prisma, actorUserId, "PLATFORM_ADMIN");
}

async function canReadCustomerReport(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  return hasPlatformRole(prisma, actorUserId, "PLATFORM_ADMIN", "PLATFORM_COMPLIANCE");
}

async function hasPlatformRole(
  prisma: PrismaClient,
  actorUserId: string,
  ...roles: Array<"PLATFORM_ADMIN" | "PLATFORM_COMPLIANCE">
): Promise<boolean> {
  const grant = await prisma.platformGrant.findFirst({
    where: { appUserId: actorUserId, role: { in: roles }, appUser: { disabledAt: null } },
    select: { id: true },
  });
  return grant !== null;
}
