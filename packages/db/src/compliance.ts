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

export type ComplianceReportQuery = {
  receivedFrom?: string;
  receivedTo?: string;
  status?: string;
  corridor?: string;
  branchId?: string;
  officerMembershipId?: string;
  trigger?: string;
  reference?: string;
  sort?: string;
  direction?: string;
  limit?: number;
  offset?: number;
};

export type ComplianceReportPage = {
  receivedDateField: string;
  receivedDateLabel: string;
  rows: ComplianceReportRow[];
  total: number;
  limit: number;
  offset: number;
  sort: string;
  direction: string;
};

export type ComplianceReportRow = {
  caseId: string;
  remittanceId: string;
  mainAgentId: string;
  transferReference: string;
  fromLabel: string | null;
  toLabel: string | null;
  senderName: string | null;
  receiverName: string | null;
  originCountry: string | null;
  originRegion: string | null;
  destinationCountry: string | null;
  destinationRegion: string | null;
  corridorCode: string | null;
  sendingBranchId: string | null;
  sendingBranchName: string | null;
  sendingBranchCountry: string | null;
  sendingLocality: string | null;
  amountMinor: number | null;
  currencyCode: string | null;
  purposeCode: string | null;
  purposeLabel: string | null;
  triggers: string[];
  triggerLabel: string | null;
  transferRevision: number | null;
  regionalRuleId: string | null;
  regionalVersion: number | null;
  singleRuleId: string | null;
  singleVersion: number | null;
  monthlyRuleId: string | null;
  monthlyVersion: number | null;
  individualLimitId: string | null;
  individualVersion: number | null;
  thresholdSource: string | null;
  status: string;
  submittedByMembershipId: string | null;
  submittedByName: string | null;
  assignedToMembershipId: string | null;
  assignedToName: string | null;
  officerMembershipId: string | null;
  officerName: string | null;
  resolvedByMembershipId: string | null;
  resolvedByName: string | null;
  decisionAction: string | null;
  decisionReason: string | null;
  submittedAt: string | null;
  queuedAt: string | null;
  receivedAt: string | null;
  firstReviewAt: string | null;
  resolvedAt: string | null;
  sendingTimezone: string | null;
  complianceTimezone: string | null;
  queueWaitMinutes: number | null;
  awaitingInformationMinutes: number | null;
  elapsedMinutes: number | null;
  elapsedKind: "open" | "resolved" | "unknown";
  receivedDateField: string;
};

export type ComplianceTimelineEntry = {
  action: string;
  at: string;
  actorKind: "USER" | "SYSTEM";
  actorMembershipId: string | null;
  actorName: string | null;
  reason: string | null;
};

export type ComplianceReportDetail = ComplianceReportRow & {
  receivedDateLabel: string;
  timeline: ComplianceTimelineEntry[];
  workedBy: string[];
};

export type ComplianceReportOptions = {
  branches: Array<{ id: string; name: string | null }>;
  officers: Array<{ membershipId: string; name: string; branchName: string }>;
  corridors: string[];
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
  assign(input: { actorUserId: string; caseId: string; membershipId: string }): Promise<FinanceResult<ComplianceCase>>;
  startReview(input: { actorUserId: string; caseId: string }): Promise<FinanceResult<ComplianceCase>>;
  receiveInformation(input: { actorUserId: string; caseId: string; reason: string }): Promise<FinanceResult<ComplianceCase>>;
  report(actorUserId: string, query: ComplianceReportQuery): Promise<FinanceResult<ComplianceReportPage>>;
  reportDetail(actorUserId: string, caseId: string): Promise<FinanceResult<ComplianceReportDetail>>;
  reportOptions(actorUserId: string): Promise<FinanceResult<ComplianceReportOptions>>;
  exportReport(actorUserId: string, query: ComplianceReportQuery): Promise<FinanceResult<ComplianceReportPage>>;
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
    assign(input) {
      return queryFinance<ComplianceCase>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_assign(
          ${input.actorUserId}::uuid,
          ${input.caseId}::uuid,
          ${input.membershipId}::uuid
        ) AS result`,
      );
    },
    startReview(input) {
      return queryFinance<ComplianceCase>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_start_review(
          ${input.actorUserId}::uuid,
          ${input.caseId}::uuid
        ) AS result`,
      );
    },
    receiveInformation(input) {
      return queryFinance<ComplianceCase>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_receive_information(
          ${input.actorUserId}::uuid,
          ${input.caseId}::uuid,
          ${input.reason}::text
        ) AS result`,
      );
    },
    report(actorUserId, query) {
      return queryFinance<ComplianceReportPage>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_report(${actorUserId}::uuid, ${JSON.stringify(query)}::jsonb) AS result`,
      );
    },
    reportDetail(actorUserId, caseId) {
      return queryFinance<ComplianceReportDetail>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_report_detail(${actorUserId}::uuid, ${caseId}::uuid) AS result`,
      );
    },
    reportOptions(actorUserId) {
      return queryFinance<ComplianceReportOptions>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_report_options(${actorUserId}::uuid) AS result`,
      );
    },
    exportReport(actorUserId, query) {
      return queryFinance<ComplianceReportPage>(
        prisma,
        Prisma.sql`SELECT app.compliance_case_report_export(${actorUserId}::uuid, ${JSON.stringify(query)}::jsonb) AS result`,
      );
    },
  };
}
