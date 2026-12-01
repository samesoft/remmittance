import { Prisma, PrismaClient } from "./generated/prisma/client";
import { queryFinance, type FinanceResult } from "./finance";

export type ComplianceHistoryEntry = {
  action: string;
  reason: string;
  at: string;
  rechecked: boolean;
};

export type ComplianceCase = {
  id: string;
  remittanceId: string;
  transferReference: string;
  senderName: string;
  amountMinor: number;
  currencyCode: string;
  submittedAt: string;
  regionCode: string | null;
  purposeCode: string;
  triggers: string[];
  thresholdSource: "REGIONAL" | "INDIVIDUAL";
  priorCountedMinor: number;
  projectedTotalMinor: number;
  monthlyThresholdMinor: number | null;
  regionalMonthlyMinor: number | null;
  individualMonthlyMinor: number | null;
  transferRevision: number;
  caseStatus: string;
  remittanceStatus: string;
  notice: string | null;
  decisionChanged: boolean;
  history: ComplianceHistoryEntry[];
};

export type ComplianceDecision = {
  result: "approved" | "changed" | "rejected" | "information_requested";
  applied: boolean;
  enqueued: boolean;
  notice: string | null;
  decisionChanged: boolean;
  case: ComplianceCase;
};

export type ComplianceRepository = {
  list(actorUserId: string): Promise<FinanceResult<ComplianceCase[]>>;
  read(actorUserId: string, caseId: string): Promise<FinanceResult<ComplianceCase>>;
  decide(input: {
    actorUserId: string;
    caseId: string;
    action: "APPROVE" | "REJECT" | "REQUEST_INFORMATION";
    reason: string;
    transferRevision: number;
    confirmChange: boolean;
  }): Promise<FinanceResult<ComplianceDecision>>;
};

export function createCompliance(prisma: PrismaClient): ComplianceRepository {
  return {
    list(actorUserId) {
      return queryFinance<ComplianceCase[]>(
        prisma,
        Prisma.sql`SELECT app.compliance_queue(${actorUserId}::uuid) AS result`,
      );
    },
    read(actorUserId, caseId) {
      return queryFinance<ComplianceCase>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_read(${actorUserId}::uuid, ${caseId}::uuid) AS result`,
      );
    },
    decide(input) {
      return queryFinance<ComplianceDecision>(
        prisma,
        Prisma.sql`SELECT app.compliance_decide(
          ${input.actorUserId}::uuid,
          ${input.caseId}::uuid,
          ${input.action}::text,
          ${input.reason}::text,
          ${input.transferRevision}::integer,
          ${input.confirmChange}::boolean
        ) AS result`,
      );
    },
  };
}
