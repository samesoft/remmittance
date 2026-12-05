import { Prisma, PrismaClient } from "./generated/prisma/client";
import { queryFinance } from "./finance";

export type FundingFigures = {
  currencyCode: string;
  approvedCreditMinor: string;
  prepaidMinor: string;
  drawnMinor: string;
  openHoldsMinor: string;
  mainAvailableMinor: string;
  givenMinor: string;
  assignedCapsMinor: string;
  branchCapMinor: string | null;
  branchUsageMinor: string | null;
  branchHoldsMinor: string | null;
  branchHeadroomMinor: string | null;
  operatorCapMinor: string | null;
  operatorUsageMinor: string | null;
  operatorHoldsMinor: string | null;
  operatorHeadroomMinor: string | null;
  branchCapConfigured: boolean;
  operatorCapConfigured: boolean;
};

export type DepositRecord = {
  id: string;
  amountMinor: string;
  currencyCode: string;
  reference: string;
  status: string;
  proposedBy: string;
  decidedBy: string;
};

export type Readiness = {
  companyProfileSaved: boolean;
  mainAgentActive: boolean;
  mainAdminAccepted: boolean;
  fundingAvailable: boolean;
  branchActiveAndCapConfigured: boolean;
  operatorMembershipActive: boolean;
};

export type MainFunding = {
  mainAgentId: string;
  figures: FundingFigures;
  deposits: DepositRecord[];
  readiness: Readiness;
};

export type BranchFunding = {
  mainAgentId: string;
  subAgentId: string;
  figures: FundingFigures;
};

export type OperatorFunding = BranchFunding & {
  membershipId: string;
};

type SnapshotRow = {
  currencyCode?: string;
  approvedCreditMinor?: string;
  prepaidMinor?: string;
  drawnMinor?: string;
  openHoldsMinor?: string;
  mainAvailableMinor?: string;
  givenMinor?: string;
  assignedCapsMinor?: string;
  branchCapMinor?: string | null;
  branchUsageMinor?: string | null;
  branchHoldsMinor?: string | null;
  branchHeadroomMinor?: string | null;
  operatorCapMinor?: string | null;
  operatorUsageMinor?: string | null;
  operatorHoldsMinor?: string | null;
  operatorHeadroomMinor?: string | null;
};

export type FundingSetupRepository = {
  readMain(mainAgentId: string): Promise<MainFunding | null>;
  readBranch(mainAgentId: string, subAgentId: string): Promise<BranchFunding | null>;
  readOperator(mainAgentId: string, subAgentId: string, membershipId: string): Promise<OperatorFunding | null>;
};

export function createFundingSetup(prisma: PrismaClient): FundingSetupRepository {
  return {
    async readMain(mainAgentId) {
      const agent = await prisma.mainAgent.findUnique({
        where: { id: mainAgentId },
        select: { id: true, status: true, deactivatedAt: true },
      });
      if (!agent) {
        return null;
      }
      const snap = await loadSnapshot(prisma, mainAgentId, null, null);
      if (!snap) {
        return null;
      }
      const [companyCount, adminCount, cappedBranch, operatorCount, deposits] = await Promise.all([
        prisma.platformCompany.count(),
        prisma.membership.count({
          where: {
            mainAgentId,
            role: { in: ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"] },
            deactivatedAt: null,
            appUser: { disabledAt: null },
            subAgent: { deactivatedAt: null },
            mainAgent: { deactivatedAt: null },
          },
        }),
        prisma.subAgentLimit.findFirst({
          where: {
            mainAgentId,
            subAgent: { status: "ACTIVE", deactivatedAt: null },
          },
          select: { id: true },
        }),
        prisma.membership.count({
          where: {
            mainAgentId,
            role: "OPERATOR",
            deactivatedAt: null,
            appUser: { disabledAt: null },
            subAgent: { status: "ACTIVE", deactivatedAt: null },
          },
        }),
        prisma.financialAdjustment.findMany({
          where: { mainAgentId, kind: "PREPAID_TOPUP" },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            amountMinor: true,
            currencyCode: true,
            reference: true,
            status: true,
            proposedBy: true,
            decidedBy: true,
          },
        }),
      ]);
      const figures = figuresFrom(snap);
      return {
        mainAgentId,
        figures,
        deposits: deposits.map((deposit) => ({
          id: deposit.id,
          amountMinor: deposit.amountMinor?.toString() ?? "0",
          currencyCode: (deposit.currencyCode ?? figures.currencyCode).trim(),
          reference: deposit.reference ?? "",
          status: deposit.status,
          proposedBy: deposit.proposedBy,
          decidedBy: deposit.decidedBy ?? "",
        })),
        readiness: {
          companyProfileSaved: companyCount > 0,
          mainAgentActive: agent.status === "ACTIVE" && agent.deactivatedAt === null,
          mainAdminAccepted: adminCount > 0,
          fundingAvailable: BigInt(figures.mainAvailableMinor) > 0n,
          branchActiveAndCapConfigured: cappedBranch !== null,
          operatorMembershipActive: operatorCount > 0,
        },
      };
    },

    async readBranch(mainAgentId, subAgentId) {
      const branch = await prisma.subAgent.findUnique({
        where: { id: subAgentId },
        select: { id: true, mainAgentId: true },
      });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return null;
      }
      const snap = await loadSnapshot(prisma, mainAgentId, subAgentId, null);
      return snap ? { mainAgentId, subAgentId, figures: figuresFrom(snap) } : null;
    },

    async readOperator(mainAgentId, subAgentId, membershipId) {
      const membership = await prisma.membership.findUnique({
        where: { id: membershipId },
        select: { id: true, mainAgentId: true, subAgentId: true, role: true },
      });
      if (
        !membership ||
        membership.mainAgentId !== mainAgentId ||
        membership.subAgentId !== subAgentId ||
        membership.role !== "OPERATOR"
      ) {
        return null;
      }
      const snap = await loadSnapshot(prisma, mainAgentId, subAgentId, membershipId);
      return snap
        ? { mainAgentId, subAgentId, membershipId, figures: figuresFrom(snap) }
        : null;
    },
  };
}

async function loadSnapshot(
  prisma: PrismaClient,
  mainAgentId: string,
  subAgentId: string | null,
  membershipId: string | null,
): Promise<SnapshotRow | null> {
  const result = await queryFinance<SnapshotRow>(
    prisma,
    Prisma.sql`SELECT app.finance_snapshot(
      ${mainAgentId}::uuid,
      ${subAgentId}::uuid,
      ${membershipId}::uuid
    ) AS result`,
  );
  return result.status === "ok" ? result.value : null;
}

function textOrNull(value: string | null | undefined): string | null {
  return value == null ? null : value;
}

function figuresFrom(snapshot: SnapshotRow): FundingFigures {
  const branchCapMinor = textOrNull(snapshot.branchCapMinor);
  const operatorCapMinor = textOrNull(snapshot.operatorCapMinor);
  return {
    currencyCode: (snapshot.currencyCode ?? "USD").trim(),
    approvedCreditMinor: snapshot.approvedCreditMinor ?? "0",
    prepaidMinor: snapshot.prepaidMinor ?? "0",
    drawnMinor: snapshot.drawnMinor ?? "0",
    openHoldsMinor: snapshot.openHoldsMinor ?? "0",
    mainAvailableMinor: snapshot.mainAvailableMinor ?? "0",
    givenMinor: snapshot.givenMinor ?? "0",
    assignedCapsMinor: snapshot.assignedCapsMinor ?? "0",
    branchCapMinor,
    branchUsageMinor: textOrNull(snapshot.branchUsageMinor),
    branchHoldsMinor: textOrNull(snapshot.branchHoldsMinor),
    branchHeadroomMinor: textOrNull(snapshot.branchHeadroomMinor),
    operatorCapMinor,
    operatorUsageMinor: textOrNull(snapshot.operatorUsageMinor),
    operatorHoldsMinor: textOrNull(snapshot.operatorHoldsMinor),
    operatorHeadroomMinor: textOrNull(snapshot.operatorHeadroomMinor),
    branchCapConfigured: branchCapMinor !== null,
    operatorCapConfigured: operatorCapMinor !== null,
  };
}
