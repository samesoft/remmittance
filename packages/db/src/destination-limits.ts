import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { queryFinance } from "./finance";

export type DestinationLimit = {
  countryCode: string;
  countryName: string;
  limitMinor: number;
  monthlyLimitMinor: number | null;
  currencyCode: string;
};

export type DestinationReview = {
  id: string;
  remittanceId: string;
  transferReference: string;
  senderName: string;
  receiverName: string;
  countryCode: string;
  countryName: string;
  principalMinor: number;
  limitMinor: number;
  monthlyLimitMinor: number | null;
  priorMinor: number | null;
  trigger: "PER_TRANSACTION" | "MONTHLY" | "BOTH";
  currencyCode: string;
  createdAt: string;
};

export type DestinationLimitBoard = {
  limits: DestinationLimit[];
  reviews: DestinationReview[];
};

export type DestinationPreview = {
  restricted: boolean;
  exceeded: boolean;
  perTransactionExceeded: boolean;
  monthlyExceeded: boolean;
  limitMinor: number | null;
  monthlyLimitMinor: number | null;
  priorMinor: number | null;
  currencyCode: string;
};

export type DestinationDecision = {
  result: "approved" | "rejected";
  enqueued: boolean;
  notice: string;
  reviewId: string;
};

export type DestinationLimitResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" | "forbidden" | "conflict" | "invalid" | "not_ready" };

export type DestinationLimitRepository = {
  read(actorUserId: string, mainAgentId: string): Promise<DestinationLimitResult<DestinationLimitBoard>>;
  save(
    actorUserId: string,
    mainAgentId: string,
    countryCode: string,
    limitMinor: number,
    monthlyLimitMinor: number | null,
  ): Promise<DestinationLimitResult<DestinationLimitBoard>>;
  remove(actorUserId: string, mainAgentId: string, countryCode: string): Promise<DestinationLimitResult<DestinationLimitBoard>>;
  preview(
    actorUserId: string,
    mainAgentId: string,
    countryCode: string,
    principalMinor: number,
    currencyCode: string,
    senderCustomerId: string | null,
  ): Promise<DestinationLimitResult<DestinationPreview>>;
  decide(input: {
    actorUserId: string;
    reviewId: string;
    action: "APPROVE" | "REJECT";
    reason: string;
  }): Promise<DestinationLimitResult<DestinationDecision>>;
};

export function createDestinationLimits(prisma: PrismaClient): DestinationLimitRepository {
  return {
    read(actorUserId, mainAgentId) {
      return call<DestinationLimitBoard>(
        prisma,
        Prisma.sql`SELECT app.destination_country_limits_read(${actorUserId}::uuid, ${mainAgentId}::uuid) AS result`,
        presentBoard,
      );
    },
    save(actorUserId, mainAgentId, countryCode, limitMinor, monthlyLimitMinor) {
      return call<DestinationLimitBoard>(
        prisma,
        Prisma.sql`SELECT app.destination_country_limit_save(
          ${actorUserId}::uuid,
          ${mainAgentId}::uuid,
          ${countryCode}::text,
          ${limitMinor}::bigint,
          ${monthlyLimitMinor}::bigint
        ) AS result`,
        presentBoard,
      );
    },
    remove(actorUserId, mainAgentId, countryCode) {
      return call<DestinationLimitBoard>(
        prisma,
        Prisma.sql`SELECT app.destination_country_limit_remove(
          ${actorUserId}::uuid,
          ${mainAgentId}::uuid,
          ${countryCode}::text
        ) AS result`,
        presentBoard,
      );
    },
    preview(actorUserId, mainAgentId, countryCode, principalMinor, currencyCode, senderCustomerId) {
      return call<DestinationPreview>(
        prisma,
        Prisma.sql`SELECT app.destination_country_preview(
          ${actorUserId}::uuid,
          ${mainAgentId}::uuid,
          ${countryCode}::text,
          ${principalMinor}::bigint,
          ${currencyCode}::text,
          ${senderCustomerId}::uuid
        ) AS result`,
        presentPreview,
      );
    },
    decide(input) {
      return call<DestinationDecision>(
        prisma,
        Prisma.sql`SELECT app.destination_country_decide(
          ${input.actorUserId}::uuid,
          ${input.reviewId}::uuid,
          ${input.action}::text,
          ${input.reason}::text
        ) AS result`,
        presentDecision,
      );
    },
  };
}

async function call<T>(
  prisma: PrismaClient,
  invocation: Prisma.Sql,
  present: (value: unknown) => T | null,
): Promise<DestinationLimitResult<T>> {
  try {
    const result = await queryFinance<unknown>(prisma, invocation);
    if (result.status !== "ok") {
      return { status: result.status === "inactive" ? "conflict" : result.status };
    }
    const value = present(result.value);
    if (!value) {
      return { status: "invalid" };
    }
    return { status: "ok", value };
  } catch (error) {
    if (missingDestinationLimits(error)) {
      return { status: "not_ready" };
    }
    throw error;
  }
}

function presentBoard(value: unknown): DestinationLimitBoard | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const body = value as { limits?: unknown; reviews?: unknown };
  if (!Array.isArray(body.limits) || !Array.isArray(body.reviews)) {
    return null;
  }
  const limits: DestinationLimit[] = [];
  for (const item of body.limits) {
    const row = presentLimit(item);
    if (!row) {
      return null;
    }
    limits.push(row);
  }
  const reviews: DestinationReview[] = [];
  for (const item of body.reviews) {
    const row = presentReview(item);
    if (!row) {
      return null;
    }
    reviews.push(row);
  }
  return { limits, reviews };
}

function presentLimit(value: unknown): DestinationLimit | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  const limitMinor = asMinor(row.limitMinor);
  const monthlyLimitMinor = row.monthlyLimitMinor == null ? null : asMinor(row.monthlyLimitMinor);
  const countryCode = asCode(row.countryCode, 2);
  const currencyCode = asCode(row.currencyCode, 3);
  if (limitMinor === null || !countryCode || !currencyCode || typeof row.countryName !== "string") {
    return null;
  }
  if (row.monthlyLimitMinor != null && monthlyLimitMinor === null) {
    return null;
  }
  return { countryCode, countryName: row.countryName, limitMinor, monthlyLimitMinor, currencyCode };
}

function presentReview(value: unknown): DestinationReview | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  const principalMinor = asMinor(row.principalMinor);
  const limitMinor = asMinor(row.limitMinor);
  const monthlyLimitMinor = row.monthlyLimitMinor == null ? null : asMinor(row.monthlyLimitMinor);
  const priorMinor = row.priorMinor == null ? null : asCounted(row.priorMinor);
  const countryCode = asCode(row.countryCode, 2);
  const currencyCode = asCode(row.currencyCode, 3);
  const trigger = row.trigger === "MONTHLY" || row.trigger === "BOTH" || row.trigger === "PER_TRANSACTION"
    ? row.trigger
    : "PER_TRANSACTION";
  if (
    principalMinor === null
    || limitMinor === null
    || !countryCode
    || !currencyCode
    || typeof row.id !== "string"
    || typeof row.remittanceId !== "string"
    || typeof row.transferReference !== "string"
    || typeof row.senderName !== "string"
    || typeof row.receiverName !== "string"
    || typeof row.countryName !== "string"
  ) {
    return null;
  }
  if (row.monthlyLimitMinor != null && monthlyLimitMinor === null) {
    return null;
  }
  if (row.priorMinor != null && priorMinor === null) {
    return null;
  }
  return {
    id: row.id,
    remittanceId: row.remittanceId,
    transferReference: row.transferReference,
    senderName: row.senderName,
    receiverName: row.receiverName,
    countryCode,
    countryName: row.countryName,
    principalMinor,
    limitMinor,
    monthlyLimitMinor,
    priorMinor,
    trigger,
    currencyCode,
    createdAt: asText(row.createdAt),
  };
}

function presentPreview(value: unknown): DestinationPreview | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  const currencyCode = asCode(row.currencyCode, 3);
  if (typeof row.restricted !== "boolean" || typeof row.exceeded !== "boolean" || !currencyCode) {
    return null;
  }
  const limitMinor = row.limitMinor == null ? null : asMinor(row.limitMinor);
  const monthlyLimitMinor = row.monthlyLimitMinor == null ? null : asMinor(row.monthlyLimitMinor);
  const priorMinor = row.priorMinor == null ? null : asCounted(row.priorMinor);
  if (row.limitMinor != null && limitMinor === null) {
    return null;
  }
  if (row.monthlyLimitMinor != null && monthlyLimitMinor === null) {
    return null;
  }
  if (row.priorMinor != null && priorMinor === null) {
    return null;
  }
  const perTransactionExceeded = typeof row.perTransactionExceeded === "boolean" ? row.perTransactionExceeded : row.exceeded;
  const monthlyExceeded = typeof row.monthlyExceeded === "boolean" ? row.monthlyExceeded : false;
  return {
    restricted: row.restricted,
    exceeded: row.exceeded,
    perTransactionExceeded,
    monthlyExceeded,
    limitMinor,
    monthlyLimitMinor,
    priorMinor,
    currencyCode,
  };
}

function presentDecision(value: unknown): DestinationDecision | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (
    (row.result !== "approved" && row.result !== "rejected")
    || typeof row.enqueued !== "boolean"
    || typeof row.notice !== "string"
    || typeof row.reviewId !== "string"
  ) {
    return null;
  }
  return { result: row.result, enqueued: row.enqueued, notice: row.notice, reviewId: row.reviewId };
}

function asCounted(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function asMinor(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function asCode(value: unknown, length: number): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const code = value.trim().toUpperCase();
  return code.length === length ? code : null;
}

function asText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return "";
}

function missingDestinationLimits(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("42883") || text.includes("destination_country_limit");
}
