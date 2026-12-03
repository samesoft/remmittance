import { Prisma, PrismaClient } from "./generated/prisma/client";
import { queryFinance, type FinanceResult } from "./finance";

export type Adjustment = {
  id: string;
  mainAgentId: string;
  kind: "PREPAID_TOPUP" | "CREDIT_REPAYMENT" | "REVERSAL";
  amountMinor: number | null;
  currencyCode: string | null;
  remittanceId: string | null;
  reference: string | null;
  status: "PROPOSED" | "POSTED" | "REJECTED";
  proposedBy: string;
  decidedBy: string | null;
  createdAt: string;
};

export type ReconciliationReport = {
  findingCount: number;
  findings: Array<{ check: string; entityId: string }>;
};

export type MonitoringSignals = {
  stuckHolds: string[];
  failedScans: string[];
  pendingScans: string[];
  outboxFailures: string[];
  stuckOutbox: string[];
  unresolvedSubmissions: string[];
};

export type ControlRepository = {
  propose(input: {
    actorUserId: string;
    mainAgentId: string;
    kind: Adjustment["kind"];
    amountMinor: bigint | null;
    currencyCode: string | null;
    remittanceId: string | null;
    reference: string | null;
    idempotencyKey: string;
  }): Promise<FinanceResult<Adjustment>>;
  approve(input: { actorUserId: string; adjustmentId: string }): Promise<FinanceResult<Adjustment>>;
  reject(input: { actorUserId: string; adjustmentId: string }): Promise<FinanceResult<Adjustment>>;
  list(actorUserId: string): Promise<FinanceResult<Adjustment[]>>;
  reconcile(actorUserId: string): Promise<FinanceResult<ReconciliationReport>>;
  signals(actorUserId: string, olderThan: string): Promise<FinanceResult<MonitoringSignals>>;
};

export function createControls(prisma: PrismaClient): ControlRepository {
  return {
    propose(input) {
      return queryFinance<Adjustment>(
        prisma,
        Prisma.sql`SELECT app.adjustment_propose(
          ${input.actorUserId}::uuid,
          ${input.mainAgentId}::uuid,
          ${input.kind}::text,
          ${input.amountMinor}::bigint,
          ${input.currencyCode}::text,
          ${input.remittanceId}::uuid,
          ${input.reference}::text,
          ${input.idempotencyKey}::text
        ) AS result`,
      );
    },
    approve(input) {
      return queryFinance<Adjustment>(
        prisma,
        Prisma.sql`SELECT app.adjustment_approve(
          ${input.actorUserId}::uuid,
          ${input.adjustmentId}::uuid
        ) AS result`,
      );
    },
    reject(input) {
      return queryFinance<Adjustment>(
        prisma,
        Prisma.sql`SELECT app.adjustment_reject(
          ${input.actorUserId}::uuid,
          ${input.adjustmentId}::uuid
        ) AS result`,
      );
    },
    list(actorUserId) {
      return queryFinance<Adjustment[]>(
        prisma,
        Prisma.sql`SELECT app.adjustment_list(${actorUserId}::uuid) AS result`,
      );
    },
    reconcile(actorUserId) {
      return queryFinance<ReconciliationReport>(
        prisma,
        Prisma.sql`SELECT app.reconcile_books(${actorUserId}::uuid) AS result`,
      );
    },
    signals(actorUserId, olderThan) {
      return queryFinance<MonitoringSignals>(
        prisma,
        Prisma.sql`SELECT app.monitoring_signals(${actorUserId}::uuid, ${olderThan}::interval) AS result`,
      );
    },
  };
}
