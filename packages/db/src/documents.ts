import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "./generated/prisma/client";
import { mapFinanceError, type FinanceResult } from "./finance";

export type DocumentMetadata = {
  id: string;
  documentType: string;
  issuingCountry: string;
  issueDate: string | null;
  expiryDate: string | null;
  maskedNumber: string | null;
  scanStatus: string;
  reviewStatus: string;
  previousDocumentId: string | null;
  createdAt: string;
};

export type UploadGrant = {
  documentId: string;
  uploadToken: string;
  expiresAt: string;
};

export type StoredDocument = {
  documentId: string;
  scanStatus: string;
};

export type ReadableDocument = {
  contentType: string;
  bytes: Buffer;
};

export type DocumentEffects = {
  writeQuarantine: (objectKey: string, bytes: Buffer, contentType: string) => Promise<void>;
  promote: (objectKey: string, bytes: Buffer, contentType: string) => Promise<void>;
  scan: () => Promise<"clean" | "rejected" | "unavailable">;
};

export type DocumentRepository = {
  openUpload(input: {
    actorUserId: string;
    customerId: string;
    documentType: string;
    issuingCountry: string;
    issueDate?: string;
    expiryDate?: string;
    fileName: string;
    contentType: string;
    byteSize: number;
    documentNumber?: string;
    previousDocumentId?: string;
  }): Promise<FinanceResult<UploadGrant>>;
  finishUpload(input: {
    actorUserId: string;
    token: string;
    bytes: Buffer;
    detectedType: string | null;
  }, effects: DocumentEffects): Promise<FinanceResult<StoredDocument>>;
  list(input: { actorUserId: string; customerId: string }): Promise<FinanceResult<DocumentMetadata[]>>;
  review(input: {
    actorUserId: string;
    customerId: string;
    documentId: string;
    decision: "APPROVED" | "REJECTED";
  }): Promise<FinanceResult<{ id: string; reviewStatus: string }>>;
  read(input: {
    actorUserId: string;
    customerId: string;
    documentId: string;
    readFinal: (objectKey: string) => Promise<Buffer | null>;
  }): Promise<FinanceResult<ReadableDocument>>;
  rescan(input: {
    actorUserId: string;
    customerId: string;
    documentId: string;
  }, effects: {
    readQuarantine: (objectKey: string) => Promise<Buffer | null>;
    detect: (bytes: Buffer) => string | null;
    promote: (objectKey: string, bytes: Buffer, contentType: string) => Promise<void>;
    scan: (bytes: Buffer) => Promise<"clean" | "rejected" | "unavailable">;
  }): Promise<FinanceResult<StoredDocument>>;
};

function jsonValue<T>(value: T | string | undefined): T | undefined {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function call<T>(run: () => Promise<T>): Promise<FinanceResult<T>> {
  try {
    return { status: "ok", value: await run() };
  } catch (error) {
    const mapped = mapFinanceError(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

export function createDocuments(prisma: PrismaClient): DocumentRepository {
  return {
    async openUpload(input) {
      const uploadToken = randomBytes(32).toString("hex");
      const result = await call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: { documentId: string; objectKey: string; expiresAt: string } }>>`
          SELECT app.document_open_upload(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentType},
            ${input.issuingCountry},
            ${input.issueDate ?? null}::date,
            ${input.expiryDate ?? null}::date,
            ${input.fileName},
            ${input.contentType},
            ${input.byteSize}::bigint,
            ${input.documentNumber ?? null},
            ${input.previousDocumentId ?? null}::uuid,
            ${tokenHash(uploadToken)}
          ) AS result
        `;
        const opened = jsonValue(rows[0]?.result);
        if (!opened?.documentId) {
          throw new Error("invalid");
        }
        return {
          documentId: opened.documentId,
          uploadToken,
          expiresAt: opened.expiresAt,
        };
      });
      return result;
    },

    async finishUpload(input, effects) {
      const hash = tokenHash(input.token);
      try {
        return await prisma.$transaction(async (tx) => {
          const grants = await tx.$queryRaw<Array<{
            document_id: string;
            byte_size: bigint;
            content_type: string;
            object_key: string;
          }>>`
            SELECT d.id AS document_id, d.byte_size, d.content_type, d.object_key
            FROM app.document_upload_grants g
            JOIN app.customer_documents d ON d.id = g.document_id
            WHERE btrim(g.token_hash) = ${hash}
              AND g.actor_user_id = ${input.actorUserId}::uuid
              AND g.used_at IS NULL
              AND g.expires_at > clock_timestamp()
            FOR UPDATE OF g
          `;
          const grant = grants[0];
          if (!grant) {
            return { status: "not_found" as const };
          }
          if (Number(grant.byte_size) !== input.bytes.length) {
            return { status: "invalid" as const };
          }
          const declared = grant.content_type.trim();
          await effects.writeQuarantine(grant.object_key, input.bytes, declared);
          const sha = createHash("sha256").update(input.bytes).digest("hex");
          await tx.$queryRaw`
            SELECT app.document_store_bytes(
              ${input.actorUserId}::uuid,
              ${hash},
              ${sha},
              ${input.bytes.length}::bigint
            )
          `;
          const typeMatches = input.detectedType === declared;
          const outcome = typeMatches ? await effects.scan() : "rejected";
          if (outcome === "clean") {
            await effects.promote(grant.object_key, input.bytes, declared);
          }
          const applied = outcome === "clean" || outcome === "rejected" ? outcome : "unavailable";
          const scanned = await tx.$queryRaw<Array<{ result: { scanStatus: string } | string }>>`
            SELECT app.document_apply_scan(${grant.document_id}::uuid, ${applied}) AS result
          `;
          const appliedScan = jsonValue(scanned[0]?.result);
          return {
            status: "ok" as const,
            value: {
              documentId: grant.document_id,
              scanStatus: appliedScan?.scanStatus ?? applied,
            },
          };
        });
      } catch (error) {
        const mapped = mapFinanceError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    list(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: DocumentMetadata[] | string }>>`
          SELECT app.document_metadata(${input.actorUserId}::uuid, ${input.customerId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result) ?? [];
      });
    },

    review(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: { id: string; reviewStatus: string } }>>`
          SELECT app.document_review(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentId}::uuid,
            ${input.decision}
          ) AS result
        `;
        const value = jsonValue(rows[0]?.result);
        if (!value) {
          throw new Error("invalid");
        }
        return value;
      });
    },

    async read(input) {
      try {
        const rows = await prisma.$queryRaw<Array<{ result: { objectKey: string; contentType: string } }>>`
          SELECT app.document_authorize_read(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentId}::uuid
          ) AS result
        `;
        const authorized = jsonValue(rows[0]?.result);
        if (!authorized?.objectKey) {
          return { status: "not_found" };
        }
        const bytes = await input.readFinal(authorized.objectKey);
        if (!bytes) {
          return { status: "not_found" };
        }
        await prisma.$queryRaw`
          SELECT app.document_record_read(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentId}::uuid
          )
        `;
        return {
          status: "ok",
          value: { contentType: authorized.contentType, bytes },
        };
      } catch (error) {
        const mapped = mapFinanceError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async rescan(input, effects) {
      try {
        const rows = await prisma.$queryRaw<Array<{ result: { objectKey: string; contentType: string } }>>`
          SELECT app.document_prepare_rescan(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentId}::uuid
          ) AS result
        `;
        const pending = jsonValue(rows[0]?.result);
        if (!pending?.objectKey) {
          return { status: "not_found" };
        }
        const bytes = await effects.readQuarantine(pending.objectKey);
        if (!bytes) {
          return { status: "not_found" };
        }
        const declared = pending.contentType.trim();
        const outcome = effects.detect(bytes) === declared ? await effects.scan(bytes) : "rejected";
        if (outcome === "clean") {
          await effects.promote(pending.objectKey, bytes, declared);
        }
        const applied = outcome === "clean" || outcome === "rejected" ? outcome : "unavailable";
        const scanned = await prisma.$queryRaw<Array<{ result: { scanStatus: string } | string }>>`
          SELECT app.document_apply_scan(${input.documentId}::uuid, ${applied}) AS result
        `;
        const appliedScan = jsonValue(scanned[0]?.result);
        return {
          status: "ok",
          value: {
            documentId: input.documentId,
            scanStatus: appliedScan?.scanStatus ?? applied,
          },
        };
      } catch (error) {
        const mapped = mapFinanceError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },
  };
}
