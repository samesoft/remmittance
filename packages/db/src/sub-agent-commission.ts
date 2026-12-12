import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { errorText, queryFinance } from "./finance";

export type CommissionCeiling = {
  countryCode: string;
  countryName: string;
  maxBps: number;
};

export type CommissionCeilingBoard = {
  ceilings: CommissionCeiling[];
};

export type SubAgentCommission = {
  countryCode: string | null;
  countryName: string | null;
  ceilingBps: number | null;
  assignedBps: number | null;
};

export type SubAgentCommissionResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" | "forbidden" | "not_ready" }
  | { status: "invalid"; reason?: string };

export type SubAgentCommissionRepository = {
  readCeilings(actorUserId: string): Promise<SubAgentCommissionResult<CommissionCeilingBoard>>;
  saveCeiling(actorUserId: string, countryCode: string, maxBps: number): Promise<SubAgentCommissionResult<CommissionCeilingBoard>>;
  removeCeiling(actorUserId: string, countryCode: string): Promise<SubAgentCommissionResult<CommissionCeilingBoard>>;
  readAssignment(actorUserId: string, subAgentId: string): Promise<SubAgentCommissionResult<SubAgentCommission>>;
  saveAssignment(
    actorUserId: string,
    subAgentId: string,
    assignedBps: number,
  ): Promise<SubAgentCommissionResult<SubAgentCommission>>;
  clearAssignment(actorUserId: string, subAgentId: string): Promise<SubAgentCommissionResult<SubAgentCommission>>;
};

export function createSubAgentCommission(prisma: PrismaClient): SubAgentCommissionRepository {
  return {
    readCeilings(actorUserId) {
      return call<CommissionCeilingBoard>(
        prisma,
        Prisma.sql`SELECT app.commission_ceilings_read(${actorUserId}::uuid) AS result`,
        presentBoard,
      );
    },
    saveCeiling(actorUserId, countryCode, maxBps) {
      return call<CommissionCeilingBoard>(
        prisma,
        Prisma.sql`SELECT app.commission_ceiling_save(${actorUserId}::uuid, ${countryCode}::text, ${maxBps}::integer) AS result`,
        presentBoard,
      );
    },
    removeCeiling(actorUserId, countryCode) {
      return call<CommissionCeilingBoard>(
        prisma,
        Prisma.sql`SELECT app.commission_ceiling_remove(${actorUserId}::uuid, ${countryCode}::text) AS result`,
        presentBoard,
      );
    },
    readAssignment(actorUserId, subAgentId) {
      return call<SubAgentCommission>(
        prisma,
        Prisma.sql`SELECT app.sub_agent_commission_read(${actorUserId}::uuid, ${subAgentId}::uuid) AS result`,
        presentAssignment,
      );
    },
    saveAssignment(actorUserId, subAgentId, assignedBps) {
      return call<SubAgentCommission>(
        prisma,
        Prisma.sql`SELECT app.sub_agent_commission_save(${actorUserId}::uuid, ${subAgentId}::uuid, ${assignedBps}::integer) AS result`,
        presentAssignment,
      );
    },
    clearAssignment(actorUserId, subAgentId) {
      return call<SubAgentCommission>(
        prisma,
        Prisma.sql`SELECT app.sub_agent_commission_clear(${actorUserId}::uuid, ${subAgentId}::uuid) AS result`,
        presentAssignment,
      );
    },
  };
}

async function call<T>(
  prisma: PrismaClient,
  invocation: Prisma.Sql,
  present: (value: unknown) => T | null,
): Promise<SubAgentCommissionResult<T>> {
  try {
    const result = await queryFinance<unknown>(prisma, invocation);
    if (result.status !== "ok") {
      if (result.status === "invalid") {
        return { status: "invalid", reason: result.reason };
      }
      if (result.status === "not_found" || result.status === "forbidden") {
        return { status: result.status };
      }
      return { status: "invalid" };
    }
    const value = present(result.value);
    if (!value) {
      return { status: "invalid" };
    }
    return { status: "ok", value };
  } catch (error) {
    const mapped = commissionFailure(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

function commissionFailure(error: unknown): SubAgentCommissionResult<never> | null {
  const text = errorText(error);
  if (text.includes("42883") || (text.includes("42P01") && text.includes("sub_agent_commission"))) {
    return { status: "not_ready" };
  }
  if (text.includes("above_ceiling")) {
    return { status: "invalid", reason: "above_ceiling" };
  }
  if (text.includes("no_ceiling")) {
    return { status: "invalid", reason: "no_ceiling" };
  }
  if (text.includes("no_country")) {
    return { status: "invalid", reason: "no_country" };
  }
  return null;
}

function presentBoard(value: unknown): CommissionCeilingBoard | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const ceilings = (value as { ceilings?: unknown }).ceilings;
  if (!Array.isArray(ceilings)) {
    return null;
  }
  const rows: CommissionCeiling[] = [];
  for (const item of ceilings) {
    const row = presentCeiling(item);
    if (!row) {
      return null;
    }
    rows.push(row);
  }
  return { ceilings: rows };
}

function presentCeiling(value: unknown): CommissionCeiling | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  const maxBps = asBps(row.maxBps);
  const countryCode = asCode(row.countryCode);
  if (maxBps === null || !countryCode || typeof row.countryName !== "string") {
    return null;
  }
  return { countryCode, countryName: row.countryName, maxBps };
}

function presentAssignment(value: unknown): SubAgentCommission | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  const countryCode = optionalCode(row.countryCode);
  const ceilingBps = optionalBps(row.ceilingBps);
  const assignedBps = optionalBps(row.assignedBps);
  const countryName = row.countryName === null || row.countryName === undefined
    ? null
    : typeof row.countryName === "string"
      ? row.countryName
      : undefined;
  if (countryCode === undefined || ceilingBps === undefined || assignedBps === undefined || countryName === undefined) {
    return null;
  }
  return { countryCode, countryName, ceilingBps, assignedBps };
}

function optionalBps(value: unknown): number | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  return asBps(value);
}

function optionalCode(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  return asCode(value);
}

function asBps(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : null;
  if (parsed === null || !Number.isInteger(parsed) || parsed < 0 || parsed > 10000) {
    return null;
  }
  return parsed;
}

function asCode(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}
