import { Prisma, PrismaClient } from "./generated/prisma/client";
import { queryFinance } from "./finance";

export type MembershipRoleName =
  | "MAIN_ADMIN"
  | "BRANCH_ADMIN"
  | "OPERATOR"
  | "DOCUMENT_REVIEWER";

export type ActiveMembership = {
  id: string;
  mainAgentId: string;
  subAgentId: string;
  role: MembershipRoleName;
};

export type Principal = {
  appUserId: string;
  authUserId: string;
  platformRoles: Array<"PLATFORM_FINANCE">;
  memberships: ActiveMembership[];
};

export type PrincipalLookup =
  | { status: "active"; principal: Principal }
  | { status: "disabled" }
  | { status: "unknown" };

export type WriteStatus = "not_found" | "inactive" | "conflict" | "forbidden" | "invalid";

export type WriteResult<T> = { status: "ok"; value: T } | { status: WriteStatus };

export type StaffGrant = {
  mainAgentId: string;
  subAgentId: string;
  authUserId: string;
  displayName: string;
};

export type MoneyLimit = {
  amountMinor: bigint;
  currencyCode?: string;
};

export type AuthorizationRepository = {
  loadPrincipal(authUserId: string): Promise<PrincipalLookup>;
  provisionMainAgent(input: { code: string; name: string }): Promise<WriteResult<{ id: string }>>;
  deactivateMainAgent(mainAgentId: string): Promise<WriteResult<{ id: string }>>;
  setApprovedCredit(
    input: { actorUserId: string; mainAgentId: string } & MoneyLimit,
  ): Promise<WriteResult<{ id: string }>>;
  setBranchCap(
    input: { actorUserId: string; subAgentId: string } & MoneyLimit,
  ): Promise<WriteResult<{ id: string }>>;
  setOperatorCap(
    input: { actorUserId: string; membershipId: string } & MoneyLimit,
  ): Promise<WriteResult<{ id: string }>>;
  createBranch(input: {
    mainAgentId: string;
    code: string;
    name: string;
  }): Promise<WriteResult<{ id: string }>>;
  deactivateBranch(input: {
    mainAgentId: string;
    subAgentId: string;
  }): Promise<WriteResult<{ id: string }>>;
  grantBranchAdmin(input: StaffGrant): Promise<WriteResult<{ membershipId: string; appUserId: string }>>;
  deactivateBranchAdmin(input: {
    mainAgentId: string;
    membershipId: string;
  }): Promise<WriteResult<{ id: string }>>;
  inviteOperator(input: StaffGrant): Promise<WriteResult<{ membershipId: string; appUserId: string }>>;
  deactivateOperator(input: {
    mainAgentId: string;
    subAgentId: string;
    membershipId: string;
  }): Promise<WriteResult<{ id: string }>>;
  grantDocumentReviewer(
    input: StaffGrant,
  ): Promise<WriteResult<{ membershipId: string; appUserId: string }>>;
  listHandledTransfers(
    membershipIds: readonly string[],
  ): Promise<Array<{ id: string; transferReference: string }>>;
};

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

export function createAuthorization(prisma: PrismaClient): AuthorizationRepository {
  return {
    async loadPrincipal(authUserId) {
      const user = await prisma.appUser.findUnique({
        where: { authUserId },
        select: {
          id: true,
          authUserId: true,
          disabledAt: true,
          platformGrants: { select: { role: true } },
          memberships: {
            where: {
              deactivatedAt: null,
              mainAgent: { is: { deactivatedAt: null } },
              subAgent: { is: { deactivatedAt: null } },
            },
            select: {
              id: true,
              mainAgentId: true,
              subAgentId: true,
              role: true,
            },
          },
        },
      });

      if (!user) {
        return { status: "unknown" };
      }
      if (user.disabledAt) {
        return { status: "disabled" };
      }

      return {
        status: "active",
        principal: {
          appUserId: user.id,
          authUserId: user.authUserId,
          platformRoles: user.platformGrants
            .filter((grant) => grant.role === "PLATFORM_FINANCE")
            .map(() => "PLATFORM_FINANCE" as const),
          memberships: user.memberships.map((membership) => ({
            id: membership.id,
            mainAgentId: membership.mainAgentId,
            subAgentId: membership.subAgentId,
            role: membership.role,
          })),
        },
      };
    },

    async provisionMainAgent(input) {
      try {
        const created = await prisma.mainAgent.create({
          data: { code: input.code, name: input.name },
          select: { id: true },
        });
        return { status: "ok", value: created };
      } catch (error) {
        if (isUniqueViolation(error)) {
          return { status: "conflict" };
        }
        throw error;
      }
    },

    async deactivateMainAgent(mainAgentId) {
      const tenant = await prisma.mainAgent.findUnique({
        where: { id: mainAgentId },
        select: { id: true, deactivatedAt: true },
      });
      if (!tenant) {
        return { status: "not_found" };
      }
      if (!tenant.deactivatedAt) {
        await prisma.mainAgent.update({
          where: { id: mainAgentId },
          data: { deactivatedAt: new Date() },
        });
      }
      return { status: "ok", value: { id: tenant.id } };
    },

    setApprovedCredit(input) {
      return queryFinance<{ id: string }>(
        prisma,
        Prisma.sql`SELECT app.finance_set_approved_credit(
          ${input.actorUserId}::uuid,
          ${input.mainAgentId}::uuid,
          ${input.amountMinor}::bigint,
          ${input.currencyCode ?? null}::text
        ) AS result`,
      );
    },

    setBranchCap(input) {
      return queryFinance<{ id: string }>(
        prisma,
        Prisma.sql`SELECT app.finance_set_branch_cap(
          ${input.actorUserId}::uuid,
          ${input.subAgentId}::uuid,
          ${input.amountMinor}::bigint,
          ${input.currencyCode ?? null}::text
        ) AS result`,
      );
    },

    setOperatorCap(input) {
      return queryFinance<{ id: string }>(
        prisma,
        Prisma.sql`SELECT app.finance_set_operator_cap(
          ${input.actorUserId}::uuid,
          ${input.membershipId}::uuid,
          ${input.amountMinor}::bigint,
          ${input.currencyCode ?? null}::text
        ) AS result`,
      );
    },

    async createBranch(input) {
      const tenant = await prisma.mainAgent.findUnique({
        where: { id: input.mainAgentId },
        select: { deactivatedAt: true },
      });
      if (!tenant) {
        return { status: "not_found" };
      }
      if (tenant.deactivatedAt) {
        return { status: "inactive" };
      }
      try {
        const created = await prisma.subAgent.create({
          data: {
            mainAgentId: input.mainAgentId,
            code: input.code,
            name: input.name,
          },
          select: { id: true },
        });
        return { status: "ok", value: created };
      } catch (error) {
        if (isUniqueViolation(error)) {
          return { status: "conflict" };
        }
        throw error;
      }
    },

    async deactivateBranch(input) {
      const branch = await prisma.subAgent.findUnique({
        where: { id: input.subAgentId },
        select: { id: true, mainAgentId: true, deactivatedAt: true },
      });
      if (!branch || branch.mainAgentId !== input.mainAgentId) {
        return { status: "not_found" };
      }
      if (!branch.deactivatedAt) {
        await prisma.subAgent.update({
          where: { id: branch.id },
          data: { deactivatedAt: new Date() },
        });
      }
      return { status: "ok", value: { id: branch.id } };
    },

    grantBranchAdmin(input) {
      return grantMembership(prisma, input, "BRANCH_ADMIN");
    },

    async deactivateBranchAdmin(input) {
      return deactivateMembership(prisma, {
        membershipId: input.membershipId,
        mainAgentId: input.mainAgentId,
        role: "BRANCH_ADMIN",
      });
    },

    inviteOperator(input) {
      return grantMembership(prisma, input, "OPERATOR");
    },

    deactivateOperator(input) {
      return deactivateMembership(prisma, {
        membershipId: input.membershipId,
        mainAgentId: input.mainAgentId,
        subAgentId: input.subAgentId,
        role: "OPERATOR",
      });
    },

    grantDocumentReviewer(input) {
      return grantMembership(prisma, input, "DOCUMENT_REVIEWER");
    },

    async listHandledTransfers(membershipIds) {
      if (membershipIds.length === 0) {
        return [];
      }
      const rows = await prisma.remittanceAgentParticipation.findMany({
        where: { membershipId: { in: [...membershipIds] } },
        select: {
          remittance: {
            select: { id: true, transferReference: true },
          },
        },
      });
      return rows.map((row) => ({
        id: row.remittance.id,
        transferReference: row.remittance.transferReference,
      }));
    },
  };
}

async function grantMembership(
  prisma: PrismaClient,
  input: StaffGrant,
  role: MembershipRoleName,
): Promise<WriteResult<{ membershipId: string; appUserId: string }>> {
  const branch = await prisma.subAgent.findUnique({
    where: { id: input.subAgentId },
    select: {
      id: true,
      mainAgentId: true,
      deactivatedAt: true,
      mainAgent: { select: { deactivatedAt: true } },
    },
  });
  if (!branch || branch.mainAgentId !== input.mainAgentId) {
    return { status: "not_found" };
  }
  if (branch.deactivatedAt || branch.mainAgent.deactivatedAt) {
    return { status: "inactive" };
  }

  const user = await ensureAppUser(prisma, input.authUserId, input.displayName);
  if (user.status !== "ok") {
    return user;
  }

  try {
    const membership = await prisma.membership.create({
      data: {
        mainAgentId: branch.mainAgentId,
        subAgentId: branch.id,
        appUserId: user.value.id,
        role,
      },
      select: { id: true },
    });
    return {
      status: "ok",
      value: { membershipId: membership.id, appUserId: user.value.id },
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { status: "conflict" };
    }
    throw error;
  }
}

async function ensureAppUser(
  prisma: PrismaClient,
  authUserId: string,
  displayName: string,
): Promise<WriteResult<{ id: string }>> {
  const existing = await prisma.appUser.findUnique({
    where: { authUserId },
    select: { id: true, disabledAt: true },
  });
  if (existing) {
    return existing.disabledAt
      ? { status: "forbidden" }
      : { status: "ok", value: { id: existing.id } };
  }

  try {
    const created = await prisma.appUser.create({
      data: { authUserId, displayName },
      select: { id: true },
    });
    return { status: "ok", value: created };
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const again = await prisma.appUser.findUnique({
      where: { authUserId },
      select: { id: true, disabledAt: true },
    });
    if (!again) {
      throw error;
    }
    return again.disabledAt
      ? { status: "forbidden" }
      : { status: "ok", value: { id: again.id } };
  }
}

async function deactivateMembership(
  prisma: PrismaClient,
  input: {
    membershipId: string;
    mainAgentId: string;
    subAgentId?: string;
    role: MembershipRoleName;
  },
): Promise<WriteResult<{ id: string }>> {
  const membership = await prisma.membership.findUnique({
    where: { id: input.membershipId },
    select: {
      id: true,
      role: true,
      mainAgentId: true,
      subAgentId: true,
      deactivatedAt: true,
    },
  });
  if (
    !membership ||
    membership.mainAgentId !== input.mainAgentId ||
    membership.role !== input.role ||
    (input.subAgentId !== undefined && membership.subAgentId !== input.subAgentId)
  ) {
    return { status: "not_found" };
  }
  if (!membership.deactivatedAt) {
    await prisma.membership.update({
      where: { id: membership.id },
      data: { deactivatedAt: new Date() },
    });
  }
  return { status: "ok", value: { id: membership.id } };
}
