import { createHash, randomBytes } from "node:crypto";
import { Prisma, PrismaClient } from "./generated/prisma/client";
import type { WriteResult } from "./authorization";

export type PlatformCompanyInput = {
  legalName: string;
  tradingName?: string;
  registrationNumber?: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  locality: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
  timezone: string;
  defaultCurrencyCode: string;
};

export type RegisterMainAgentInput = {
  code: string;
  legalName: string;
  tradingName?: string;
  registrationNumber?: string;
  email: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2?: string;
  locality: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
  administratorName: string;
  administratorEmail: string;
};

export type UpdateMainAgentInput = Omit<RegisterMainAgentInput, "code" | "administratorName" | "administratorEmail">;

const invitationDays = 7;

export type CompanyProfile = {
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  timezone: string;
  defaultCurrencyCode: string;
};

export type AgentSummary = {
  id: string;
  code: string;
  legalName: string;
  countryCode: string;
  locality: string;
  status: "DRAFT" | "ACTIVE" | "SUSPENDED";
  inviteState: "none" | "pending" | "sent" | "failed" | "accepted";
  fundingLabel: string;
};

export type AgentDetail = AgentSummary & {
  tradingName: string;
  registrationNumber: string;
  email: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  administrators: Array<{
    name: string;
    email: string;
    role: string;
    state: string;
  }>;
  subAgents: Array<{
    id: string;
    code: string;
    name: string;
    status: string;
  }>;
  audit: Array<{
    id: string;
    action: string;
    recordedAt: string;
  }>;
};

export type RegistrationReceipt = {
  agent: AgentSummary;
  invitationId: string;
  deliveryStatus: string;
  replay: boolean;
  token: string | null;
  administratorEmail: string;
};

export type InvitationIssue = {
  invitationId: string;
  token: string;
  email: string;
  agentName: string;
};

export type PlatformRepository = {
  readCompany(): Promise<CompanyProfile | null>;
  saveCompany(actorUserId: string, input: PlatformCompanyInput): Promise<WriteResult<CompanyProfile>>;
  listAgents(): Promise<AgentSummary[]>;
  readAgent(mainAgentId: string): Promise<AgentDetail | null>;
  updateAgent(actorUserId: string, mainAgentId: string, input: UpdateMainAgentInput): Promise<WriteResult<AgentDetail>>;
  registerAgent(
    actorUserId: string,
    registrationKey: string,
    input: RegisterMainAgentInput,
  ): Promise<WriteResult<RegistrationReceipt>>;
  recordDelivery(invitationId: string, delivered: boolean): Promise<string>;
  reissueInvitation(mainAgentId: string): Promise<WriteResult<InvitationIssue>>;
  activateAgent(actorUserId: string, mainAgentId: string): Promise<WriteResult<AgentSummary>>;
  suspendAgent(actorUserId: string, mainAgentId: string): Promise<WriteResult<AgentSummary>>;
  listPlatformUsers(actorUserId: string): Promise<PlatformUser[]>;
  provisionPlatformUser(
    actorUserId: string,
    input: { name: string; username: string; password: string; role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE" },
  ): Promise<WriteResult<PlatformUser>>;
  updatePlatformSignIn(
    actorUserId: string,
    appUserId: string,
    input: { username: string; currentPassword: string; newPassword: string },
  ): Promise<WriteResult<{ username: string; email: string }> | { status: "current_password" }>;
  readRoleMenus(role: string): Promise<string[]>;
  replaceRoleMenus(actorUserId: string, role: string, hrefs: string[]): Promise<WriteResult<{ role: string; hrefs: string[] }>>;
  setSinglePlatformRole(
    actorUserId: string,
    appUserId: string,
    role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE",
  ): Promise<WriteResult<{ role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE" }>>;
};

export type PlatformUser = {
  appUserId: string;
  name: string;
  username: string;
  email: string;
  role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE";
  roles: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE">;
  accessStatus: "ACTIVE" | "DISABLED";
  self: boolean;
};

type AgentRow = {
  id: string;
  code: string;
  name: string;
  legalName: string | null;
  tradingName: string | null;
  registrationNumber: string | null;
  email: string | null;
  phone: string | null;
  timezone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  status: "DRAFT" | "ACTIVE" | "SUSPENDED";
};

export function createPlatform(prisma: PrismaClient): PlatformRepository {
  return {
    async readCompany() {
      const company = await prisma.platformCompany.findFirst();
      return company ? companyProfile(company) : null;
    },

    async saveCompany(actorUserId, input) {
      const currency = await prisma.currency.findUnique({
        where: { code: input.defaultCurrencyCode },
        select: { code: true },
      });
      if (!currency) {
        return { status: "invalid" };
      }
      const data = {
        legalName: input.legalName,
        tradingName: blank(input.tradingName),
        registrationNumber: blank(input.registrationNumber),
        email: input.email,
        phone: input.phone,
        defaultCurrencyCode: input.defaultCurrencyCode,
        timezone: input.timezone,
        addressLine1: input.addressLine1,
        addressLine2: blank(input.addressLine2),
        locality: input.locality,
        region: blank(input.region),
        postalCode: blank(input.postalCode),
        countryCode: input.countryCode,
        updatedById: actorUserId,
      };
      const existing = await prisma.platformCompany.findFirst({ select: { id: true } });
      const saved = existing
        ? await prisma.platformCompany.update({ where: { id: existing.id }, data })
        : await prisma.platformCompany.create({
            data: { ...data, singleton: true, status: "ACTIVE", createdById: actorUserId },
          });
      return { status: "ok", value: companyProfile(saved) };
    },

    async listAgents() {
      const rows = await prisma.mainAgent.findMany({ orderBy: { createdAt: "desc" } });
      return summarize(prisma, rows);
    },

    async readAgent(mainAgentId) {
      const row = await prisma.mainAgent.findUnique({ where: { id: mainAgentId } });
      if (!row) {
        return null;
      }
      const summary = (await summarize(prisma, [row]))[0];
      if (!summary) {
        return null;
      }
      const [invitations, memberships, branches, audit] = await Promise.all([
        prisma.staffInvitation.findMany({
          where: { mainAgentId, membershipRole: { in: ["MAIN_AGENT_ADMIN", "MAIN_ADMIN"] } },
          orderBy: { createdAt: "desc" },
          select: {
            inviteeName: true,
            email: true,
            membershipRole: true,
            status: true,
            deliveryStatus: true,
          },
        }),
        prisma.membership.findMany({
          where: { mainAgentId, role: { in: ["MAIN_AGENT_ADMIN", "MAIN_ADMIN"] } },
          select: {
            role: true,
            deactivatedAt: true,
            appUser: { select: { displayName: true } },
          },
        }),
        prisma.subAgent.findMany({
          where: { mainAgentId },
          orderBy: { code: "asc" },
          select: { id: true, code: true, name: true, status: true },
        }),
        prisma.auditEvent.findMany({
          where: { mainAgentId },
          orderBy: { recordedAt: "desc" },
          take: 50,
          select: { id: true, action: true, recordedAt: true },
        }),
      ]);
      return {
        ...summary,
        tradingName: row.tradingName ?? "",
        registrationNumber: row.registrationNumber ?? "",
        email: row.email ?? "",
        phone: row.phone ?? "",
        timezone: row.timezone ?? "",
        addressLine1: row.addressLine1 ?? "",
        addressLine2: row.addressLine2 ?? "",
        locality: row.locality ?? "",
        region: row.region ?? "",
        postalCode: row.postalCode ?? "",
        administrators: [
          ...invitations.map((invitation) => ({
            name: invitation.inviteeName ?? "",
            email: invitation.email,
            role: invitation.membershipRole ?? "",
            state: `${invitation.status} · ${invitation.deliveryStatus}`,
          })),
          ...memberships.map((membership) => ({
            name: membership.appUser.displayName,
            email: "",
            role: membership.role,
            state: membership.deactivatedAt ? "DISABLED" : "ACTIVE",
          })),
        ],
        subAgents: branches,
        audit: audit.map((event) => ({
          id: event.id,
          action: event.action,
          recordedAt: event.recordedAt.toISOString(),
        })),
      };
    },

    async updateAgent(actorUserId, mainAgentId, input) {
      const existing = await prisma.mainAgent.findUnique({ where: { id: mainAgentId }, select: { id: true } });
      if (!existing) {
        return { status: "not_found" };
      }
      await prisma.mainAgent.update({
        where: { id: mainAgentId },
        data: {
          name: blank(input.tradingName) ?? input.legalName,
          legalName: input.legalName,
          tradingName: blank(input.tradingName),
          registrationNumber: blank(input.registrationNumber),
          email: input.email,
          phone: input.phone,
          timezone: input.timezone,
          addressLine1: input.addressLine1,
          addressLine2: blank(input.addressLine2),
          locality: input.locality,
          region: blank(input.region),
          postalCode: blank(input.postalCode),
          countryCode: input.countryCode,
          updatedById: actorUserId,
        },
      });
      const agent = await this.readAgent(mainAgentId);
      if (!agent) {
        return { status: "not_found" };
      }
      return { status: "ok", value: agent };
    },

    async registerAgent(actorUserId, registrationKey, input) {
      const hash = createHash("sha256").update(canonical(input)).digest("hex");
      try {
        return await prisma.$transaction(async (tx) => {
          const existing = await tx.mainAgent.findUnique({ where: { registrationKey } });
          if (existing) {
            if (existing.registrationHash !== hash) {
              return { status: "conflict" as const };
            }
            return { status: "ok" as const, value: await receipt(tx, existing, true, null) };
          }
          const company = await tx.platformCompany.findFirst({ select: { id: true } });
          const created = await tx.mainAgent.create({
            data: {
              code: input.code,
              name: blank(input.tradingName) ?? input.legalName,
              legalName: input.legalName,
              tradingName: blank(input.tradingName),
              registrationNumber: blank(input.registrationNumber),
              email: input.email,
              phone: input.phone,
              timezone: input.timezone,
              addressLine1: input.addressLine1,
              addressLine2: blank(input.addressLine2),
              locality: input.locality,
              region: blank(input.region),
              postalCode: blank(input.postalCode),
              countryCode: input.countryCode,
              status: "DRAFT",
              platformCompanyId: company?.id,
              createdById: actorUserId,
              registrationKey,
              registrationHash: hash,
            },
          });
          const token = randomBytes(32).toString("hex");
          await tx.staffInvitation.create({
            data: {
              email: input.administratorEmail,
              inviteeName: input.administratorName,
              membershipRole: "MAIN_AGENT_ADMIN",
              mainAgentId: created.id,
              status: "PENDING",
              expiresAt: new Date(Date.now() + invitationDays * 24 * 60 * 60 * 1000),
              tokenSha256: createHash("sha256").update(token).digest("hex"),
              deliveryStatus: "PENDING",
              invitedById: actorUserId,
            },
          });
          return { status: "ok" as const, value: await receipt(tx, created, false, token) };
        });
      } catch (error) {
        if (!isUnique(error)) {
          throw error;
        }
        const existing = await prisma.mainAgent.findUnique({ where: { registrationKey } });
        if (existing && existing.registrationHash === hash) {
          return { status: "ok", value: await receipt(prisma, existing, true, null) };
        }
        return { status: "conflict" };
      }
    },

    async recordDelivery(invitationId, delivered) {
      const updated = await prisma.staffInvitation.update({
        where: { id: invitationId },
        data: { deliveryStatus: delivered ? "SENT" : "FAILED" },
        select: { deliveryStatus: true },
      });
      return updated.deliveryStatus;
    },

    async reissueInvitation(mainAgentId) {
      const agent = await prisma.mainAgent.findUnique({
        where: { id: mainAgentId },
        select: { id: true, legalName: true, name: true },
      });
      if (!agent) {
        return { status: "not_found" };
      }
      const invitation = await prisma.staffInvitation.findFirst({
        where: { mainAgentId, status: "PENDING", membershipRole: "MAIN_AGENT_ADMIN" },
        orderBy: { createdAt: "desc" },
      });
      if (!invitation) {
        return { status: "not_found" };
      }
      const token = randomBytes(32).toString("hex");
      await prisma.staffInvitation.update({
        where: { id: invitation.id },
        data: {
          tokenSha256: createHash("sha256").update(token).digest("hex"),
          deliveryStatus: "PENDING",
          expiresAt: new Date(Date.now() + invitationDays * 24 * 60 * 60 * 1000),
        },
      });
      return {
        status: "ok",
        value: {
          invitationId: invitation.id,
          token,
          email: invitation.email,
          agentName: agent.legalName ?? agent.name,
        },
      };
    },

    activateAgent(actorUserId, mainAgentId) {
      return setStatus(prisma, actorUserId, mainAgentId, "ACTIVE");
    },

    suspendAgent(actorUserId, mainAgentId) {
      return setStatus(prisma, actorUserId, mainAgentId, "SUSPENDED");
    },

    async listPlatformUsers(actorUserId) {
      const grants = await prisma.platformGrant.findMany({
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
        include: {
          appUser: { select: { id: true, displayName: true, authUserId: true, disabledAt: true } },
        },
      });
      const authIds = [...new Set(grants.map((grant) => grant.appUser.authUserId).filter(Boolean))];
      const emails = await signInEmails(prisma, authIds);
      const users: PlatformUser[] = [];
      for (const grant of grants) {
        const role = grant.role === "PLATFORM_FINANCE" ? "PLATFORM_FINANCE" : "PLATFORM_ADMIN";
        const existing = users.find((person) => person.appUserId === grant.appUser.id);
        if (existing) {
          if (!existing.roles.includes(role)) {
            existing.roles.push(role);
          }
          continue;
        }
        const email = emails.get(grant.appUser.authUserId) ?? "";
        users.push({
          appUserId: grant.appUser.id,
          name: grant.appUser.displayName,
          username: email.split("@")[0]?.trim() ?? "",
          email,
          role,
          roles: [role],
          accessStatus: grant.appUser.disabledAt ? "DISABLED" : "ACTIVE",
          self: grant.appUser.id === actorUserId,
        });
      }
      return users;
    },

    async provisionPlatformUser(actorUserId, input) {
      try {
        const rows = await prisma.$queryRaw<
          Array<{ app_user_id: string; sign_in_username: string; sign_in_email: string; platform_role: string }>
        >`
          SELECT app_user_id, sign_in_username, sign_in_email, platform_role
          FROM app.provision_platform_user(
            ${actorUserId}::uuid,
            ${input.name},
            ${input.username},
            ${input.password},
            ${input.role}
          )
        `;
        const row = rows[0];
        const role = row?.platform_role === "PLATFORM_ADMIN" || row?.platform_role === "PLATFORM_FINANCE" ? row.platform_role : "";
        if (!row || !role) {
          return { status: "invalid" as const };
        }
        return {
          status: "ok" as const,
          value: {
            appUserId: row.app_user_id,
            name: input.name.trim(),
            username: row.sign_in_username,
            email: row.sign_in_email,
            role,
            roles: [role],
            accessStatus: "ACTIVE" as const,
            self: false,
          },
        };
      } catch (error) {
        const mapped = provisionFailure(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async updatePlatformSignIn(actorUserId, appUserId, input) {
      try {
        const rows = await prisma.$queryRaw<
          Array<{ app_user_id: string; sign_in_username: string; sign_in_email: string }>
        >`
          SELECT app_user_id, sign_in_username, sign_in_email
          FROM app.update_platform_sign_in(
            ${actorUserId}::uuid,
            ${appUserId}::uuid,
            ${input.username},
            ${input.currentPassword},
            ${input.newPassword}
          )
        `;
        const row = rows[0];
        if (!row) {
          return { status: "invalid" as const };
        }
        return {
          status: "ok" as const,
          value: { username: row.sign_in_username, email: row.sign_in_email },
        };
      } catch (error) {
        const mapped = signInUpdateFailure(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async readRoleMenus(role) {
      const rows = await prisma.$queryRaw<Array<{ href: string }>>`
        SELECT href FROM app.role_menu_grants WHERE role = ${role} ORDER BY href
      `;
      return rows.map((row) => row.href);
    },

    async replaceRoleMenus(actorUserId, role, hrefs) {
      const admin = await prisma.platformGrant.findFirst({
        where: { appUserId: actorUserId, role: "PLATFORM_ADMIN", appUser: { disabledAt: null } },
        select: { id: true },
      });
      if (!admin) {
        return { status: "forbidden" as const };
      }
      if (role === "PLATFORM_ADMIN" && !hrefs.includes("/platform/role-menus")) {
        return { status: "invalid" as const };
      }
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`DELETE FROM app.role_menu_grants WHERE role = ${role}`;
        for (const href of hrefs) {
          await tx.$executeRaw`INSERT INTO app.role_menu_grants (role, href) VALUES (${role}, ${href})`;
        }
      });
      return { status: "ok" as const, value: { role, hrefs } };
    },

    async setSinglePlatformRole(actorUserId, appUserId, role) {
      try {
        const rows = await prisma.$queryRaw<Array<{ set_single_platform_role: string }>>`
          SELECT app.set_single_platform_role(${actorUserId}::uuid, ${appUserId}::uuid, ${role}) AS set_single_platform_role
        `;
        const saved = rows[0]?.set_single_platform_role;
        if (saved !== "PLATFORM_ADMIN" && saved !== "PLATFORM_FINANCE") {
          return { status: "invalid" as const };
        }
        return { status: "ok" as const, value: { role: saved } };
      } catch (error) {
        const mapped = signInUpdateFailure(error);
        if (
          mapped?.status === "forbidden" ||
          mapped?.status === "not_found" ||
          mapped?.status === "conflict" ||
          mapped?.status === "invalid"
        ) {
          return { status: mapped.status };
        }
        throw error;
      }
    },
  };
}

async function summarize(prisma: PrismaClient, rows: AgentRow[]): Promise<AgentSummary[]> {
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) {
    return [];
  }
  const [facilities, prepaid, invitations, memberships] = await Promise.all([
    prisma.fundingFacility.groupBy({
      by: ["mainAgentId"],
      where: { mainAgentId: { in: ids } },
      _sum: { approvedCreditMinor: true },
    }),
    prisma.$queryRaw<Array<{ main_agent_id: string; prepaid: bigint }>>(Prisma.sql`
      SELECT l.main_agent_id,
             COALESCE(SUM(l.credit_minor - l.debit_minor), 0)::bigint AS prepaid
      FROM app.journal_lines l
      JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
      WHERE a.kind = 'PREPAID'
        AND l.main_agent_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      GROUP BY l.main_agent_id
    `),
    prisma.staffInvitation.findMany({
      where: {
        mainAgentId: { in: ids },
        membershipRole: { in: ["MAIN_AGENT_ADMIN", "MAIN_ADMIN"] },
      },
      orderBy: { createdAt: "desc" },
      select: { mainAgentId: true, status: true, deliveryStatus: true },
    }),
    prisma.membership.findMany({
      where: {
        mainAgentId: { in: ids },
        role: { in: ["MAIN_AGENT_ADMIN", "MAIN_ADMIN"] },
        deactivatedAt: null,
      },
      select: { mainAgentId: true },
    }),
  ]);
  const funded = new Set<string>();
  for (const row of facilities) {
    if (money(row._sum.approvedCreditMinor) > 0n) {
      funded.add(row.mainAgentId);
    }
  }
  for (const row of prepaid) {
    if (money(row.prepaid) > 0n) {
      funded.add(row.main_agent_id);
    }
  }
  const accepted = new Set(memberships.map((row) => row.mainAgentId));
  return rows.map((row) => {
    const invitation = invitations.find((item) => item.mainAgentId === row.id);
    return {
      id: row.id,
      code: row.code,
      legalName: row.legalName ?? row.name,
      countryCode: row.countryCode ?? "",
      locality: row.locality ?? "",
      status: row.status,
      inviteState: inviteState(invitation, accepted.has(row.id)),
      fundingLabel: fundingLabel(row.status, funded.has(row.id)),
    };
  });
}

async function setStatus(
  prisma: PrismaClient,
  actorUserId: string,
  mainAgentId: string,
  status: "ACTIVE" | "SUSPENDED",
): Promise<WriteResult<AgentSummary>> {
  const existing = await prisma.mainAgent.findUnique({ where: { id: mainAgentId } });
  if (!existing) {
    return { status: "not_found" };
  }
  const updated =
    existing.status === status
      ? existing
      : await prisma.mainAgent.update({
          where: { id: mainAgentId },
          data: {
            status,
            updatedById: actorUserId,
            ...(status === "ACTIVE"
              ? { activatedById: actorUserId }
              : { suspendedById: actorUserId }),
          },
        });
  const summary = (await summarize(prisma, [updated]))[0];
  if (!summary) {
    return { status: "not_found" };
  }
  return { status: "ok", value: summary };
}

async function receipt(
  db: PrismaClient | Prisma.TransactionClient,
  agent: AgentRow,
  replay: boolean,
  token: string | null,
): Promise<RegistrationReceipt> {
  const invitation = await db.staffInvitation.findFirst({
    where: { mainAgentId: agent.id, status: "PENDING", membershipRole: "MAIN_AGENT_ADMIN" },
    orderBy: { createdAt: "desc" },
  });
  if (!invitation) {
    throw new Error("pending invitation missing");
  }
  const funded = await db.fundingFacility.count({
    where: { mainAgentId: agent.id, approvedCreditMinor: { gt: 0 } },
  });
  return {
    replay,
    token,
    invitationId: invitation.id,
    deliveryStatus: invitation.deliveryStatus,
    administratorEmail: invitation.email,
    agent: {
      id: agent.id,
      code: agent.code,
      legalName: agent.legalName ?? agent.name,
      countryCode: agent.countryCode ?? "",
      locality: agent.locality ?? "",
      status: agent.status,
      inviteState: inviteState(invitation, false),
      fundingLabel: fundingLabel(agent.status, funded > 0),
    },
  };
}

function companyProfile(company: {
  legalName: string;
  tradingName: string | null;
  registrationNumber: string | null;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  locality: string;
  region: string | null;
  postalCode: string | null;
  countryCode: string;
  timezone: string;
  defaultCurrencyCode: string;
}): CompanyProfile {
  return {
    legalName: company.legalName,
    tradingName: company.tradingName ?? "",
    registrationNumber: company.registrationNumber ?? "",
    email: company.email,
    phone: company.phone,
    addressLine1: company.addressLine1,
    addressLine2: company.addressLine2 ?? "",
    locality: company.locality,
    region: company.region ?? "",
    postalCode: company.postalCode ?? "",
    countryCode: company.countryCode,
    timezone: company.timezone,
    defaultCurrencyCode: company.defaultCurrencyCode.trim(),
  };
}

function inviteState(
  invitation: { status: string; deliveryStatus: string } | undefined,
  acceptedMembership: boolean,
): AgentSummary["inviteState"] {
  if (invitation?.status === "PENDING") {
    if (invitation.deliveryStatus === "FAILED") {
      return "failed";
    }
    if (invitation.deliveryStatus === "SENT") {
      return "sent";
    }
    return "pending";
  }
  if (invitation?.status === "ACCEPTED" || acceptedMembership) {
    return "accepted";
  }
  return "none";
}

function fundingLabel(status: AgentRow["status"], available: boolean): string {
  if (status === "SUSPENDED") {
    return "Suspended";
  }
  if (status === "DRAFT") {
    return "Draft";
  }
  return available ? "Active" : "Active — no funding available";
}

function blank(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function canonical(value: RegisterMainAgentInput): string {
  return JSON.stringify(value, Object.keys(value).sort());
}

function money(value: bigint | number | string | null | undefined): bigint {
  if (value == null) {
    return 0n;
  }
  return BigInt(value);
}

async function signInEmail(prisma: PrismaClient, authUserId: string): Promise<string> {
  if (!authUserId) {
    return "";
  }
  const mapped = await signInEmails(prisma, [authUserId]);
  return mapped.get(authUserId) ?? "";
}

async function signInEmails(prisma: PrismaClient, authUserIds: string[]): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  if (authUserIds.length === 0) {
    return emails;
  }
  const idList = Prisma.join(authUserIds.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await prisma.$queryRaw<Array<{ auth_user_id: string; email: string | null }>>`
    SELECT auth_user_id::text AS auth_user_id, app.sign_in_email(auth_user_id) AS email
    FROM unnest(ARRAY[${idList}]::uuid[]) AS auth_user_id
  `;
  for (const row of rows) {
    emails.set(row.auth_user_id, row.email?.trim() ?? "");
  }
  return emails;
}

function databaseErrorText(error: unknown): string {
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

function provisionFailure(error: unknown): { status: "forbidden" | "conflict" | "invalid" } | undefined {
  const text = databaseErrorText(error);
  if (/42501|\bforbidden\b/.test(text)) {
    return { status: "forbidden" };
  }
  if (/23505|\bconflict\b/.test(text)) {
    return { status: "conflict" };
  }
  if (/22023|\binvalid\b/.test(text)) {
    return { status: "invalid" };
  }
  return undefined;
}

function signInUpdateFailure(
  error: unknown,
): { status: "forbidden" | "conflict" | "invalid" | "not_found" | "current_password" } | undefined {
  const text = databaseErrorText(error);
  if (/28P01|current_password/.test(text)) {
    return { status: "current_password" };
  }
  if (/P0002|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
  return provisionFailure(error);
}

function isUnique(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
