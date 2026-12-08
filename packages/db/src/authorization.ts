import { Prisma, PrismaClient } from "./generated/prisma/client";
import { queryFinance } from "./finance";

export type MembershipRoleName =
  | "MAIN_ADMIN"
  | "MAIN_AGENT_ADMIN"
  | "BRANCH_ADMIN"
  | "SUB_AGENT_ADMIN"
  | "OPERATOR"
  | "DOCUMENT_REVIEWER";

export type ActiveMembership = {
  id: string;
  mainAgentId: string;
  subAgentId: string;
  businessName: string;
  branchName: string;
  role: MembershipRoleName;
};

export type Principal = {
  appUserId: string;
  authUserId: string;
  platformRoles: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE" | "PLATFORM_COMPLIANCE">;
  platformCompanyName?: string;
  displayName?: string;
  username?: string;
  mustChangePassword?: boolean;
  memberships: ActiveMembership[];
};

export type PrincipalLookup =
  | { status: "active"; principal: Principal; membershipQueryMs?: number }
  | { status: "disabled" }
  | { status: "unknown" };

export type WriteStatus =
  | "not_found"
  | "inactive"
  | "conflict"
  | "forbidden"
  | "invalid"
  | "expired";

export type WriteResult<T> = { status: "ok"; value: T } | { status: WriteStatus; reason?: string };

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
  seatMainAdmin(input: {
    mainAgentId: string;
    authUserId: string;
    displayName: string;
    branchCode: string;
    branchName: string;
  }): Promise<WriteResult<{ membershipId: string; subAgentId: string; appUserId: string }>>;
  listMainAgents(): Promise<Array<{ id: string; code: string; name: string }>>;
  listBranches(
    mainAgentIds: readonly string[],
  ): Promise<Array<{ id: string; mainAgentId: string; mainAgentName: string; code: string; name: string }>>;
  readWorkplace(
    appUserId: string,
    membershipId: string,
  ): Promise<{
    businessName: string;
    branchName: string;
    role: string;
    currencyCode: string | null;
    currencyExponent: number | null;
    countryCode: string | null;
  } | null>;
  listOperators(
    mainAgentId: string,
    subAgentId: string,
  ): Promise<Array<{ membershipId: string; displayName: string; authUserId: string }>>;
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
  clearOperatorCap(input: {
    actorUserId: string;
    membershipId: string;
  }): Promise<WriteResult<{ cleared: boolean }>>;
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
  changeOwnPassword(
    actorUserId: string,
    input: { currentPassword: string; newPassword: string },
  ): Promise<WriteResult<{ changed: true }> | { status: "current_password" }>;
  updateOwnSignIn(
    actorUserId: string,
    input: { username: string; currentPassword: string; newPassword?: string },
  ): Promise<
    | { status: "ok"; value: { username: string; passwordChanged: boolean } }
    | { status: "current_password" | "invalid" | "conflict" | "not_found" | "not_ready" }
  >;
};

const staffSignInDomain = "@staff.remit.local";

function signInUsername(email: string | null): string {
  const value = email?.trim().toLowerCase() ?? "";
  return value.endsWith(staffSignInDomain) ? value.slice(0, -staffSignInDomain.length) : email?.trim() ?? "";
}

function passwordErrorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown): void => {
    if (!current || typeof current !== "object" || seen.has(current) || parts.length > 20) {
      return;
    }
    seen.add(current);
    const record = current as Record<string, unknown>;
    for (const key of ["code", "message"]) {
      if (typeof record[key] === "string") {
        parts.push(record[key]);
      }
    }
    visit(record.meta);
    visit(record.cause);
  };
  visit(error);
  return parts.join("\n");
}

type LoadedPrincipalRow = {
  id: string;
  auth_user_id: string;
  disabled_at: Date | null;
  must_change_password: boolean;
  platform_roles: unknown;
  platform_company_name: string | null;
  display_name: string | null;
  sign_in_email: string | null;
  memberships: unknown;
};

const membershipRoles = new Set<MembershipRoleName>([
  "MAIN_ADMIN",
  "MAIN_AGENT_ADMIN",
  "BRANCH_ADMIN",
  "SUB_AGENT_ADMIN",
  "OPERATOR",
  "DOCUMENT_REVIEWER",
]);

function jsonValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function platformRolesFrom(value: unknown): Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE" | "PLATFORM_COMPLIANCE"> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((role) =>
    role === "PLATFORM_ADMIN" || role === "PLATFORM_FINANCE" || role === "PLATFORM_COMPLIANCE" ? [role] : [],
  );
}

function membershipsFrom(value: unknown): ActiveMembership[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const memberships: ActiveMembership[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") {
      continue;
    }
    const item = row as Record<string, unknown>;
    const role = item.role;
    if (
      typeof item.id !== "string" ||
      typeof item.mainAgentId !== "string" ||
      typeof item.subAgentId !== "string" ||
      typeof item.businessName !== "string" ||
      typeof item.branchName !== "string" ||
      typeof role !== "string" ||
      !membershipRoles.has(role as MembershipRoleName)
    ) {
      continue;
    }
    memberships.push({
      id: item.id,
      mainAgentId: item.mainAgentId,
      subAgentId: item.subAgentId,
      businessName: item.businessName,
      branchName: item.branchName,
      role: role as MembershipRoleName,
    });
  }
  return memberships;
}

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
      const membershipStarted = Date.now();
      // One round trip. Nested Prisma reads were a query per relation, and each
      // remote round trip was visible as "Checking the session."
      const rows = await prisma.$queryRaw<LoadedPrincipalRow[]>`
        SELECT
          u.id::text AS id,
          u.auth_user_id::text AS auth_user_id,
          u.disabled_at,
          u.must_change_password,
          btrim(u.display_name) AS display_name,
          app.sign_in_email(u.auth_user_id) AS sign_in_email,
          COALESCE((
            SELECT jsonb_agg(g.role ORDER BY g.role)
            FROM app.platform_grants g
            WHERE g.app_user_id = u.id
          ), '[]'::jsonb) AS platform_roles,
          (
            SELECT COALESCE(NULLIF(btrim(c.legal_name), ''), NULLIF(btrim(c.trading_name), ''))
            FROM app.platform_companies c
            LIMIT 1
          ) AS platform_company_name,
          COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', m.id,
                'mainAgentId', m.main_agent_id,
                'subAgentId', m.sub_agent_id,
                'role', m.role,
                'businessName', COALESCE(
                  NULLIF(btrim(ma.legal_name), ''),
                  NULLIF(btrim(ma.trading_name), ''),
                  btrim(ma.name)
                ),
                'branchName', btrim(sa.name)
              )
              ORDER BY m.created_at, m.id
            )
            FROM app.memberships m
            JOIN app.main_agents ma
              ON ma.id = m.main_agent_id
             AND ma.deactivated_at IS NULL
            JOIN app.sub_agents sa
              ON sa.id = m.sub_agent_id
             AND sa.main_agent_id = m.main_agent_id
             -- A draft is stamped inactive so it cannot spend. The administrator can still sign in.
             AND (sa.deactivated_at IS NULL OR sa.status = 'DRAFT')
            WHERE m.app_user_id = u.id
              AND m.deactivated_at IS NULL
          ), '[]'::jsonb) AS memberships
        FROM app.app_users u
        WHERE u.auth_user_id = ${authUserId}::uuid
      `;
      const user = rows[0];
      if (!user) {
        return { status: "unknown" };
      }
      if (user.disabled_at) {
        return { status: "disabled" };
      }

      const platformRoles = platformRolesFrom(jsonValue(user.platform_roles));
      const platformCompanyName = platformRoles.length ? user.platform_company_name?.trim() ?? "" : "";
      const membershipQueryMs = Date.now() - membershipStarted;
      return {
        status: "active",
        membershipQueryMs,
        principal: {
          appUserId: user.id,
          authUserId: user.auth_user_id,
          platformRoles,
          ...(platformCompanyName ? { platformCompanyName } : {}),
          displayName: user.display_name?.trim() ?? "",
          username: signInUsername(user.sign_in_email),
          ...(user.must_change_password ? { mustChangePassword: true } : {}),
          memberships: membershipsFrom(jsonValue(user.memberships)),
        },
      };
    },

    async changeOwnPassword(actorUserId, input) {
      try {
        const rows = await prisma.$queryRaw<Array<{ app_user_id: string }>>`
          SELECT app_user_id
          FROM app.change_own_password(
            ${actorUserId}::uuid,
            ${input.currentPassword},
            ${input.newPassword}
          )
        `;
        if (!rows[0]) {
          return { status: "invalid" };
        }
        return { status: "ok", value: { changed: true } };
      } catch (error) {
        const text = passwordErrorText(error);
        if (/28P01|current_password/.test(text)) {
          return { status: "current_password" };
        }
        if (/22023|\binvalid\b/.test(text)) {
          return { status: "invalid" };
        }
        if (/42501|\bforbidden\b/.test(text) || /P0002|\bnot_found\b/.test(text)) {
          return { status: "forbidden" };
        }
        throw error;
      }
    },

    async updateOwnSignIn(actorUserId, input) {
      const nextPassword = input.newPassword && input.newPassword.length > 0 ? input.newPassword : null;
      try {
        const rows = await prisma.$queryRaw<Array<{ sign_in_username: string; password_changed: boolean }>>`
          SELECT sign_in_username, password_changed
          FROM app.update_own_sign_in(
            ${actorUserId}::uuid,
            ${input.username},
            ${input.currentPassword},
            ${nextPassword}
          )
        `;
        const row = rows[0];
        if (!row?.sign_in_username) {
          return { status: "invalid" };
        }
        return { status: "ok", value: { username: row.sign_in_username, passwordChanged: row.password_changed } };
      } catch (error) {
        const text = passwordErrorText(error);
        if (/update_own_sign_in/.test(text) && /does not exist/.test(text)) {
          return { status: "not_ready" };
        }
        if (/28P01|current_password/.test(text)) {
          return { status: "current_password" };
        }
        if (/username_taken|P0001|23505/.test(text)) {
          return { status: "conflict" };
        }
        if (/P0002|\bnot_found\b/.test(text)) {
          return { status: "not_found" };
        }
        if (/22023|\binvalid\b/.test(text)) {
          return { status: "invalid" };
        }
        throw error;
      }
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

    async seatMainAdmin(input) {
      const tenant = await prisma.mainAgent.findUnique({
        where: { id: input.mainAgentId },
        select: { id: true, deactivatedAt: true },
      });
      if (!tenant) {
        return { status: "not_found" };
      }
      if (tenant.deactivatedAt) {
        return { status: "inactive" };
      }
      const existing = await prisma.subAgent.findFirst({
        where: { mainAgentId: tenant.id, code: input.branchCode },
        select: { id: true, deactivatedAt: true },
      });
      if (existing?.deactivatedAt) {
        return { status: "inactive" };
      }
      let subAgentId = existing?.id;
      if (!subAgentId) {
        try {
          const created = await prisma.subAgent.create({
            data: {
              mainAgentId: tenant.id,
              code: input.branchCode,
              name: input.branchName,
            },
            select: { id: true },
          });
          subAgentId = created.id;
        } catch (error) {
          if (isUniqueViolation(error)) {
            return { status: "conflict" };
          }
          throw error;
        }
      }
      const granted = await grantMembership(
        prisma,
        {
          mainAgentId: tenant.id,
          subAgentId,
          authUserId: input.authUserId,
          displayName: input.displayName,
        },
        "MAIN_ADMIN",
      );
      if (granted.status !== "ok") {
        return granted;
      }
      return {
        status: "ok",
        value: {
          membershipId: granted.value.membershipId,
          subAgentId,
          appUserId: granted.value.appUserId,
        },
      };
    },

    async listMainAgents() {
      return prisma.mainAgent.findMany({
        where: { deactivatedAt: null },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      });
    },

    async readWorkplace(appUserId, membershipId) {
      const membership = await prisma.membership.findFirst({
        where: { id: membershipId, appUserId, deactivatedAt: null },
        select: {
          role: true,
          subAgent: { select: { name: true, countryCode: true } },
          mainAgent: {
            select: {
              name: true,
              countryCode: true,
              operatingCountry: true,
              sendingCurrencyCode: true,
              sendingCurrency: { select: { minorUnitExponent: true } },
            },
          },
        },
      });
      if (!membership) {
        return null;
      }
      return {
        businessName: membership.mainAgent.name,
        branchName: membership.subAgent.name,
        role: membership.role,
        currencyCode: membership.mainAgent.sendingCurrencyCode?.trim() ?? null,
        currencyExponent: membership.mainAgent.sendingCurrency?.minorUnitExponent ?? null,
        countryCode: deskCountry(
          membership.mainAgent.operatingCountry,
          membership.mainAgent.countryCode,
          membership.subAgent.countryCode,
        ),
      };
    },

    async listBranches(mainAgentIds) {
      if (mainAgentIds.length === 0) {
        return [];
      }
      const rows = await prisma.subAgent.findMany({
        where: { mainAgentId: { in: [...mainAgentIds] }, deactivatedAt: null },
        select: {
          id: true,
          mainAgentId: true,
          code: true,
          name: true,
          mainAgent: { select: { name: true } },
        },
        orderBy: { code: "asc" },
      });
      return rows.map((row) => ({
        id: row.id,
        mainAgentId: row.mainAgentId,
        mainAgentName: row.mainAgent.name,
        code: row.code,
        name: row.name,
      }));
    },

    async listOperators(mainAgentId, subAgentId) {
      const rows = await prisma.membership.findMany({
        where: { mainAgentId, subAgentId, role: "OPERATOR", deactivatedAt: null },
        select: {
          id: true,
          appUser: { select: { displayName: true, authUserId: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      return rows.map((row) => ({
        membershipId: row.id,
        displayName: row.appUser.displayName,
        authUserId: row.appUser.authUserId,
      }));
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

    clearOperatorCap(input) {
      return queryFinance<{ cleared: boolean }>(
        prisma,
        Prisma.sql`SELECT app.finance_clear_operator_cap(
          ${input.actorUserId}::uuid,
          ${input.membershipId}::uuid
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

function deskCountry(...codes: Array<string | null>): string | null {
  for (const value of codes) {
    const code = value?.trim().toUpperCase() ?? "";
    if (/^[A-Z]{2}$/.test(code)) {
      return code;
    }
  }
  return null;
}
