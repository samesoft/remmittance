import { Prisma, PrismaClient } from "./generated/prisma/client";

export type FundingPosition = {
  prepaidMinor: string;
  drawnMinor: string;
  approvedCreditMinor: string;
  openHoldsMinor: string;
  mainAvailableMinor: string;
  branchUsageMinor?: string;
  branchHeadroomMinor?: string;
  operatorUsageMinor?: string;
  operatorHeadroomMinor?: string;
  replayed: boolean;
  holdId?: string;
  journalEntryId?: string;
};

export type FinanceCommand = {
  actorUserId: string;
  idempotencyKey: string;
};

export type FinanceStatus = "not_found" | "inactive" | "conflict" | "forbidden" | "invalid";

export type FinanceResult<T> = { status: "ok"; value: T } | { status: FinanceStatus; reason?: string };

export type FinanceRepository = {
  topUp(
    input: FinanceCommand & { mainAgentId: string; amountMinor: bigint; currencyCode?: string },
  ): Promise<FinanceResult<FundingPosition>>;
  reserve(input: FinanceCommand & { remittanceId: string }): Promise<FinanceResult<FundingPosition>>;
  capture(input: FinanceCommand & { remittanceId: string }): Promise<FinanceResult<FundingPosition>>;
  release(input: FinanceCommand & { remittanceId: string }): Promise<FinanceResult<FundingPosition>>;
  recordPayout(input: FinanceCommand & { remittanceId: string }): Promise<FinanceResult<FundingPosition>>;
  reverse(input: FinanceCommand & { remittanceId: string }): Promise<FinanceResult<FundingPosition>>;
  repay(
    input: FinanceCommand & { remittanceId: string; amountMinor: bigint; reference: string },
  ): Promise<FinanceResult<FundingPosition>>;
};

export function errorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown): void => {
    if (typeof current === "string") {
      parts.push(current);
      return;
    }
    if (!current || typeof current !== "object" || seen.has(current)) {
      return;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    for (const key of ["code", "message", "sqlState"]) {
      if (typeof record[key] === "string") {
        parts.push(record[key]);
      }
    }
    visit(record.meta);
    visit(record.cause);
    visit(record.driverAdapterError);
  };
  visit(error);
  return parts.join("\n");
}

export function mapFinanceError(error: unknown): { status: FinanceStatus; reason?: string } | undefined {
  const text = errorText(error);
  if (/over_allocation/.test(text)) {
    return { status: "conflict", reason: "over_allocation" };
  }
  if (/42501|insufficient_privilege|\bforbidden\b/.test(text)) {
    return { status: "forbidden" };
  }
  if (/\binactive\b/.test(text)) {
    return { status: "inactive" };
  }
  if (/02000|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
  if (/\binvalid\b/.test(text)) {
    return { status: "invalid" };
  }
  if (/23514|23505|check_violation|unique_violation|\bconflict\b/.test(text)) {
    return { status: "conflict" };
  }
  return undefined;
}

export async function queryFinance<T>(
  prisma: PrismaClient,
  invocation: Prisma.Sql,
): Promise<FinanceResult<T>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ result: T | string }>>(invocation);
    const value = rows[0]?.result;
    if (value === undefined || value === null) {
      return { status: "invalid" };
    }
    const parsed = typeof value === "string" ? (JSON.parse(value) as T) : value;
    return { status: "ok", value: parsed };
  } catch (error) {
    const mapped = mapFinanceError(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

export function createFinance(prisma: PrismaClient): FinanceRepository {
  return {
    topUp(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_top_up(
          ${input.actorUserId}::uuid,
          ${input.mainAgentId}::uuid,
          ${input.amountMinor}::bigint,
          ${input.currencyCode ?? null}::text,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    reserve(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_reserve(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    capture(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_capture(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    release(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_release(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    recordPayout(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_payout(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    reverse(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_reverse(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    repay(input) {
      return queryFinance<FundingPosition>(
        prisma,
        Prisma.sql`SELECT app.finance_repay(
          ${input.actorUserId}::uuid,
          ${input.remittanceId}::uuid,
          ${input.amountMinor}::bigint,
          ${input.reference}::text,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
  };
}
