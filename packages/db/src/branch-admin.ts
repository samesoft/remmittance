import { createHash, randomBytes } from "node:crypto";
import { platformUsernameDomain } from "@remit/contracts";
import { Prisma, PrismaClient } from "./generated/prisma/client";
import type { WriteResult } from "./authorization";

const invitationDays = 7;

export type BranchAddress = {
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
};

export type BranchSummary = {
  id: string;
  code: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "SUSPENDED";
  invitationStatus: string;
  signInState: "temporary" | "ready" | "none";
};

export type StaffRow = {
  name: string;
  email: string;
  role: string;
  membershipStatus: string;
  invitationStatus: string;
  membershipId: string;
};

export type TenantUser = StaffRow & {
  branchId: string;
  branchName: string;
  branchCode: string;
  self: boolean;
  authUserId: string;
};

export type StaffEdit = {
  name: string;
  role?: "MAIN_AGENT_ADMIN" | "SUB_AGENT_ADMIN" | "OPERATOR";
};

export type StaffScope = {
  mainAgentId: string;
  subAgentId?: string;
};

export type StaffSignIn = {
  authUserId: string;
  email: string;
};

export type BranchDetail = BranchSummary &
  BranchAddress & {
    email: string;
    phone: string;
    timezone: string;
    countryFromMainAgent: boolean;
    staff: StaffRow[];
  };

export type BranchList = {
  mainAgentName: string;
  mainAgentAddress: BranchAddress;
  branches: BranchSummary[];
};

export type IssuedInvitation = {
  invitationId: string;
  token: string | null;
  email: string;
  agentName: string;
  deliveryStatus: string;
  replay: boolean;
};

export type AcceptedInvitation = {
  membershipId: string;
  role: string;
  mainAgentId: string;
  subAgentId: string;
};

export type CreateSubAgentInput = {
  code: string;
  name: string;
  email?: string;
  phone: string;
  timezone: string;
  addressLine1?: string;
  addressLine2?: string;
  locality?: string;
  region?: string;
  postalCode?: string;
  countryCode?: string;
  copyMainAgentAddress: boolean;
  administratorName: string;
  administratorEmail?: string;
  administratorUsername?: string;
  administratorPassword?: string;
  sendInvitation?: boolean;
};

export type UpdateSubAgentInput = {
  name: string;
  email?: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2?: string;
  locality: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
};

export type BranchAdminRepository = {
  listBranches(mainAgentId: string): Promise<BranchList | null>;
  readBranch(mainAgentId: string, subAgentId: string): Promise<BranchDetail | null>;
  createBranch(
    actorUserId: string,
    mainAgentId: string,
    registrationKey: string,
    input: CreateSubAgentInput,
  ): Promise<WriteResult<IssuedInvitation & { branch: BranchSummary }>>;
  updateBranch(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    input: UpdateSubAgentInput,
  ): Promise<WriteResult<BranchDetail>>;
  setBranchStatus(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    status: "ACTIVE" | "SUSPENDED",
  ): Promise<WriteResult<BranchSummary>>;
  inviteOperator(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    idempotencyKey: string,
    input: { name: string; email: string },
  ): Promise<WriteResult<IssuedInvitation>>;
  reissueInvitation(
    mainAgentId: string,
    subAgentId: string,
    invitationId?: string,
  ): Promise<WriteResult<IssuedInvitation>>;
  recordDelivery(invitationId: string, delivered: boolean): Promise<string>;
  disableOperator(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    membershipId: string,
  ): Promise<WriteResult<{ id: string }>>;
  listTenantStaff(mainAgentId: string, actorUserId: string): Promise<TenantUser[] | null>;
  updateStaff(
    actorUserId: string,
    scope: StaffScope,
    membershipId: string,
    input: StaffEdit,
  ): Promise<WriteResult<{ membershipId: string }>>;
  staffSignIn(scope: StaffScope, membershipId: string): Promise<StaffSignIn | null>;
  recordPasswordReset(actorUserId: string, mainAgentId: string, membershipId: string): Promise<void>;
  acceptInvitation(input: {
    authUserId: string;
    email: string;
    token: string;
  }): Promise<WriteResult<AcceptedInvitation>>;
  createInvitedAccount(input: {
    token: string;
    username: string;
    password: string;
  }): Promise<WriteResult<AcceptedInvitation>>;
  createBranchOperator(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    idempotencyKey: string,
    input: { name: string; username: string; password: string; token: string },
  ): Promise<WriteResult<{ membershipId: string; username: string; replay: boolean }>>;
  reissuePasswordLink(
    actorUserId: string,
    mainAgentId: string,
    subAgentId: string,
    membershipId: string,
    token: string,
  ): Promise<WriteResult<{ username: string }>>;
  updatePasswordFromLink(input: { token: string; password: string }): Promise<WriteResult<{ username: string }>>;
};

export function createBranchAdmin(prisma: PrismaClient): BranchAdminRepository {
  return {
    async listBranches(mainAgentId) {
      const tenant = await prisma.mainAgent.findUnique({ where: { id: mainAgentId } });
      if (!tenant) {
        return null;
      }
      const branches = await prisma.subAgent.findMany({
        where: { mainAgentId },
        orderBy: { code: "asc" },
      });
      const invitations = await prisma.staffInvitation.findMany({
        where: { mainAgentId, membershipRole: "SUB_AGENT_ADMIN" },
        orderBy: { createdAt: "desc" },
        select: { subAgentId: true, status: true, deliveryStatus: true },
      });
      const signIns = await branchSignIns(prisma, mainAgentId);
      return {
        mainAgentName: tenant.legalName ?? tenant.name,
        mainAgentAddress: addressOf(tenant),
        branches: branches.map((branch) => ({
          id: branch.id,
          code: branch.code,
          name: branch.name,
          status: branch.status,
          invitationStatus: invitationLabel(
            invitations.find((invitation) => invitation.subAgentId === branch.id),
          ),
          signInState: signIns.get(branch.id) ?? "none",
        })),
      };
    },

    async readBranch(mainAgentId, subAgentId) {
      const branch = await prisma.subAgent.findUnique({ where: { id: subAgentId } });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return null;
      }
      const staff = await staffRows(prisma, branch.id);
      const invitation = staff.find((row) => row.role === "SUB_AGENT_ADMIN");
      const signIns = await branchSignIns(prisma, mainAgentId);
      const tenant = await prisma.mainAgent.findUnique({
        where: { id: mainAgentId },
        select: { countryCode: true },
      });
      const inheritedCountry = parentCountry(tenant?.countryCode);
      return {
        id: branch.id,
        code: branch.code,
        name: branch.name,
        status: branch.status,
        invitationStatus: invitation?.invitationStatus ?? "none",
        signInState: signIns.get(branch.id) ?? "none",
        email: branch.email ?? "",
        phone: branch.phone ?? "",
        timezone: branch.timezone ?? "",
        ...addressOf(branch),
        countryCode: inheritedCountry ?? (branch.countryCode ?? "").trim(),
        countryFromMainAgent: inheritedCountry !== null,
        staff,
      };
    },

    async createBranch(actorUserId, mainAgentId, registrationKey, input) {
      const hash = createHash("sha256").update(canonical(input)).digest("hex");
      try {
        return await prisma.$transaction(async (tx) => {
          const existing = await tx.subAgent.findUnique({ where: { registrationKey } });
          if (existing) {
            if (existing.mainAgentId !== mainAgentId || existing.registrationHash !== hash) {
              return { status: "conflict" as const };
            }
            const invitation = await pendingAdminInvite(tx, existing.id);
            const signIns = await branchSignIns(tx, mainAgentId);
            return {
              status: "ok" as const,
              value: issued(invitation, existing.name, true, null, summary(existing, invitation, signIns.get(existing.id) ?? "none")),
            };
          }
          const tenant = await tx.mainAgent.findUnique({ where: { id: mainAgentId } });
          if (!tenant || tenant.deactivatedAt) {
            return { status: "inactive" as const };
          }
          const copied = input.copyMainAgentAddress ? addressOf(tenant) : null;
          if (copied && (!copied.addressLine1 || !copied.locality || !copied.countryCode)) {
            return { status: "invalid" as const };
          }
          const taken = await tx.subAgent.findFirst({
            where: { mainAgentId, code: input.code },
            select: { id: true },
          });
          if (taken) {
            return { status: "conflict" as const, reason: "code" };
          }
          const created = await tx.subAgent.create({
            data: {
              mainAgentId,
              code: input.code,
              name: input.name,
              legalName: input.name,
              email: blank(input.email),
              phone: input.phone,
              timezone: input.timezone,
              addressLine1: blank(copied?.addressLine1 || input.addressLine1),
              addressLine2: copied ? blank(copied.addressLine2) : blank(input.addressLine2),
              locality: blank(copied?.locality || input.locality),
              region: copied ? blank(copied.region) : blank(input.region),
              postalCode: copied ? blank(copied.postalCode) : blank(input.postalCode),
              countryCode: parentCountry(tenant.countryCode) ?? blank((copied?.countryCode || input.countryCode || "").toUpperCase()),
              status: "DRAFT",
              createdById: actorUserId,
              registrationKey,
              registrationHash: hash,
            },
          });
          if (!input.sendInvitation) {
            const rows = await tx.$queryRaw<Array<{ sign_in_username: string }>>`
              SELECT sign_in_username
              FROM app.provision_branch_admin(
                ${actorUserId}::uuid,
                ${created.id}::uuid,
                ${input.administratorName},
                ${input.administratorUsername ?? ""},
                ${input.administratorPassword ?? ""}
              )
            `;
            if (!rows[0]?.sign_in_username) {
              throw new Error("administrator was not created");
            }
            return {
              status: "ok" as const,
              value: issued(null, created.name, false, null, summary(created, null, "temporary")),
            };
          }
          const token = randomBytes(32).toString("hex");
          const invitation = await tx.staffInvitation.create({
            data: {
              email: input.administratorEmail ?? "",
              inviteeName: input.administratorName,
              membershipRole: "SUB_AGENT_ADMIN",
              mainAgentId,
              subAgentId: created.id,
              status: "PENDING",
              expiresAt: new Date(Date.now() + invitationDays * 24 * 60 * 60 * 1000),
              tokenSha256: createHash("sha256").update(token).digest("hex"),
              deliveryStatus: "PENDING",
              invitedById: actorUserId,
            },
          });
          return {
            status: "ok" as const,
            value: issued(invitation, created.name, false, token, summary(created, invitation)),
          };
        });
      } catch (error) {
        const mapped = provisionFailure(error);
        if (mapped) {
          return mapped.status === "conflict" ? { status: "conflict", reason: "username" } : mapped;
        }
        if (!isUnique(error)) {
          throw error;
        }
        const existing = await prisma.subAgent.findUnique({ where: { registrationKey } });
        if (
          existing &&
          existing.mainAgentId === mainAgentId &&
          existing.registrationHash === hash
        ) {
          const invitation = await pendingAdminInvite(prisma, existing.id);
          const signIns = await branchSignIns(prisma, mainAgentId);
          return {
            status: "ok",
            value: issued(invitation, existing.name, true, null, summary(existing, invitation, signIns.get(existing.id) ?? "none")),
          };
        }
        if (existing) {
          return { status: "conflict" };
        }
        const taken = await prisma.subAgent.findFirst({
          where: { mainAgentId, code: input.code },
          select: { id: true },
        });
        return taken ? { status: "conflict", reason: "code" } : { status: "conflict" };
      }
    },

    async updateBranch(actorUserId, mainAgentId, subAgentId, input) {
      const branch = await prisma.subAgent.findUnique({ where: { id: subAgentId } });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return { status: "not_found" };
      }
      const tenant = await prisma.mainAgent.findUnique({
        where: { id: mainAgentId },
        select: { countryCode: true },
      });
      await prisma.subAgent.update({
        where: { id: subAgentId },
        data: {
          name: input.name,
          legalName: input.name,
          email: blank(input.email),
          phone: input.phone,
          timezone: input.timezone,
          addressLine1: input.addressLine1,
          addressLine2: blank(input.addressLine2),
          locality: input.locality,
          region: blank(input.region),
          postalCode: blank(input.postalCode),
          countryCode: parentCountry(tenant?.countryCode) ?? input.countryCode,
          updatedById: actorUserId,
        },
      });
      const detail = await this.readBranch(mainAgentId, subAgentId);
      return detail ? { status: "ok", value: detail } : { status: "not_found" };
    },

    async setBranchStatus(actorUserId, mainAgentId, subAgentId, status) {
      const branch = await prisma.subAgent.findUnique({ where: { id: subAgentId } });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return { status: "not_found" };
      }
      const updated =
        branch.status === status
          ? branch
          : await prisma.subAgent.update({
              where: { id: subAgentId },
              data: {
                status,
                updatedById: actorUserId,
                ...(status === "ACTIVE"
                  ? { activatedById: actorUserId }
                  : { suspendedById: actorUserId }),
              },
            });
      const invitation = await pendingAdminInvite(prisma, updated.id);
      return { status: "ok", value: summary(updated, invitation) };
    },

    async inviteOperator(actorUserId, mainAgentId, subAgentId, idempotencyKey, input) {
      const branch = await prisma.subAgent.findUnique({
        where: { id: subAgentId },
        select: { id: true, mainAgentId: true, name: true, status: true },
      });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return { status: "not_found" };
      }
      if (branch.status !== "DRAFT" && branch.status !== "ACTIVE") {
        return { status: "inactive" };
      }
      const existing = await prisma.staffInvitation.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (
          existing.mainAgentId !== mainAgentId ||
          existing.subAgentId !== subAgentId ||
          existing.email !== input.email ||
          existing.membershipRole !== "OPERATOR"
        ) {
          return { status: "conflict" };
        }
        return { status: "ok", value: issued(existing, branch.name, true, null) };
      }
      const token = randomBytes(32).toString("hex");
      try {
        const invitation = await prisma.staffInvitation.create({
          data: {
            email: input.email,
            inviteeName: input.name,
            membershipRole: "OPERATOR",
            mainAgentId,
            subAgentId,
            status: "PENDING",
            expiresAt: new Date(Date.now() + invitationDays * 24 * 60 * 60 * 1000),
            tokenSha256: createHash("sha256").update(token).digest("hex"),
            deliveryStatus: "PENDING",
            idempotencyKey,
            invitedById: actorUserId,
          },
        });
        return { status: "ok", value: issued(invitation, branch.name, false, token) };
      } catch (error) {
        if (!isUnique(error)) {
          throw error;
        }
        return { status: "conflict" };
      }
    },

    async reissueInvitation(mainAgentId, subAgentId, invitationId) {
      const invitation = await prisma.staffInvitation.findFirst({
        where: {
          mainAgentId,
          subAgentId,
          status: "PENDING",
          ...(invitationId ? { id: invitationId } : { membershipRole: "SUB_AGENT_ADMIN" }),
        },
        orderBy: { createdAt: "desc" },
      });
      if (!invitation) {
        return { status: "not_found" };
      }
      const branch = await prisma.subAgent.findUnique({
        where: { id: subAgentId },
        select: { name: true },
      });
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
          agentName: branch?.name ?? "",
          deliveryStatus: "PENDING",
          replay: false,
        },
      };
    },

    async recordDelivery(invitationId, delivered) {
      const updated = await prisma.staffInvitation.update({
        where: { id: invitationId },
        data: { deliveryStatus: delivered ? "SENT" : "FAILED" },
        select: { deliveryStatus: true },
      });
      return updated.deliveryStatus;
    },

    async disableOperator(actorUserId, mainAgentId, subAgentId, membershipId) {
      const membership = await prisma.membership.findUnique({ where: { id: membershipId } });
      if (
        !membership ||
        membership.mainAgentId !== mainAgentId ||
        membership.subAgentId !== subAgentId
      ) {
        return { status: "not_found" };
      }
      if (membership.role !== "OPERATOR") {
        return { status: "forbidden" };
      }
      if (!membership.deactivatedAt) {
        await prisma.membership.update({
          where: { id: membership.id },
          data: { accessStatus: "DISABLED", updatedById: actorUserId },
        });
      }
      return { status: "ok", value: { id: membership.id } };
    },

    async listTenantStaff(mainAgentId, actorUserId) {
      const tenant = await prisma.mainAgent.findUnique({ where: { id: mainAgentId }, select: { id: true } });
      if (!tenant) {
        return null;
      }
      const branches = await prisma.subAgent.findMany({
        where: { mainAgentId },
        orderBy: { code: "asc" },
        select: { id: true, name: true, code: true },
      });
      const users: TenantUser[] = [];
      for (const branch of branches) {
        const staff = await staffRows(prisma, branch.id);
        const memberships = await prisma.membership.findMany({
          where: { subAgentId: branch.id },
          select: { id: true, appUserId: true, appUser: { select: { authUserId: true } } },
        });
        for (const person of staff) {
          const owner = memberships.find((item) => item.id === person.membershipId);
          const email = person.email.trim() || (await signInEmail(prisma, owner?.appUser.authUserId ?? ""));
          users.push({
            ...person,
            email,
            branchId: branch.id,
            branchName: branch.name,
            branchCode: branch.code,
            self: owner?.appUserId === actorUserId,
            authUserId: owner?.appUser.authUserId ?? "",
          });
        }
      }
      return users;
    },

    async updateStaff(actorUserId, scope, membershipId, input) {
      const membership = await prisma.membership.findUnique({
        where: { id: membershipId },
        select: { id: true, mainAgentId: true, subAgentId: true, appUserId: true, role: true },
      });
      if (!membership || membership.mainAgentId !== scope.mainAgentId) {
        return { status: "not_found" };
      }
      if (scope.subAgentId && membership.subAgentId !== scope.subAgentId) {
        return { status: "not_found" };
      }
      const decision = staffRoleDecision({
        actorUserId,
        subjectUserId: membership.appUserId,
        currentRole: membership.role,
        nextRole: input.role ?? membership.role,
        branchScoped: Boolean(scope.subAgentId),
      });
      if (decision === "forbidden") {
        return { status: "forbidden" };
      }
      try {
        await prisma.$transaction(async (tx) => {
          await tx.appUser.update({
            where: { id: membership.appUserId },
            data: { displayName: input.name.trim(), updatedById: actorUserId },
          });
          if (decision === "change" && input.role) {
            await tx.membership.update({
              where: { id: membership.id },
              data: { role: input.role, updatedById: actorUserId },
            });
          }
        });
      } catch (error) {
        if (isUnique(error)) {
          return { status: "conflict" };
        }
        throw error;
      }
      return { status: "ok", value: { membershipId: membership.id } };
    },

    async staffSignIn(scope, membershipId) {
      const membership = await prisma.membership.findUnique({
        where: { id: membershipId },
        select: {
          mainAgentId: true,
          subAgentId: true,
          appUser: { select: { authUserId: true, id: true } },
        },
      });
      if (!membership || membership.mainAgentId !== scope.mainAgentId) {
        return null;
      }
      if (scope.subAgentId && membership.subAgentId !== scope.subAgentId) {
        return null;
      }
      const invitation = await prisma.staffInvitation.findFirst({
        where: { acceptedAppUserId: membership.appUser.id, mainAgentId: scope.mainAgentId },
        orderBy: { acceptedAt: "desc" },
        select: { email: true },
      });
      const email = invitation?.email?.trim() || (await signInEmail(prisma, membership.appUser.authUserId));
      return { authUserId: membership.appUser.authUserId, email };
    },

    async recordPasswordReset(actorUserId, mainAgentId, membershipId) {
      await prisma.auditEvent.create({
        data: {
          mainAgentId,
          actorUserId,
          action: "staff.password_reset_requested",
          entityType: "memberships",
          entityId: membershipId,
          metadata: {},
        },
      });
    },

    async acceptInvitation(input) {
      const tokenSha256 = createHash("sha256").update(input.token).digest("hex");
      try {
        return await prisma.$transaction(async (tx) => {
          const invitation = await tx.staffInvitation.findFirst({ where: { tokenSha256 } });
          if (!invitation || !invitation.membershipRole || !invitation.subAgentId || !invitation.mainAgentId) {
            return { status: "not_found" as const };
          }
          if (invitation.status === "ACCEPTED") {
            return { status: "conflict" as const };
          }
          if (invitation.status !== "PENDING") {
            return { status: "forbidden" as const };
          }
          const clock = await tx.$queryRaw<Array<{ expired: boolean }>>`
            SELECT expires_at <= clock_timestamp() AS expired
            FROM app.staff_invitations
            WHERE id = ${invitation.id}::uuid
          `;
          if (clock[0]?.expired === true) {
            await tx.staffInvitation.update({
              where: { id: invitation.id },
              data: { status: "EXPIRED" },
            });
            return { status: "expired" as const };
          }
          if (!invitationMatchesAccount(invitation.email, input.email)) {
            return { status: "forbidden" as const };
          }
          const existingUser = await tx.appUser.findUnique({
            where: { authUserId: input.authUserId },
            select: { id: true, disabledAt: true },
          });
          if (existingUser?.disabledAt) {
            return { status: "forbidden" as const };
          }
          const user = existingUser ?? (await ensureUser(tx, input.authUserId, invitation.inviteeName ?? input.email));
          const claimed = await tx.staffInvitation.updateMany({
            where: { id: invitation.id, status: "PENDING" },
            data: {
              status: "ACCEPTED",
              acceptedAt: new Date(),
              acceptedAppUserId: user.id,
            },
          });
          if (claimed.count !== 1) {
            return { status: "conflict" as const };
          }
          const membership = await tx.membership.create({
            data: {
              mainAgentId: invitation.mainAgentId,
              subAgentId: invitation.subAgentId,
              appUserId: user.id,
              role: invitation.membershipRole,
              createdById: invitation.invitedById,
            },
            select: { id: true },
          });
          return {
            status: "ok" as const,
            value: {
              membershipId: membership.id,
              role: invitation.membershipRole,
              mainAgentId: invitation.mainAgentId,
              subAgentId: invitation.subAgentId,
            },
          };
        });
      } catch (error) {
        if (isUnique(error)) {
          return { status: "conflict" };
        }
        throw error;
      }
    },

    async createInvitedAccount(input) {
      const tokenSha256 = createHash("sha256").update(input.token).digest("hex");
      try {
        const rows = await prisma.$queryRaw<
          Array<{ membership_id: string; membership_role: string; main_agent_id: string; sub_agent_id: string }>
        >`
          SELECT membership_id, membership_role, main_agent_id, sub_agent_id
          FROM app.create_invited_account(${tokenSha256}, ${input.username}, ${input.password})
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        return {
          status: "ok",
          value: {
            membershipId: row.membership_id,
            role: row.membership_role,
            mainAgentId: row.main_agent_id,
            subAgentId: row.sub_agent_id,
          },
        };
      } catch (error) {
        const mapped = invitedAccountFailure(error);
        if (mapped?.status === "expired") {
          await prisma.staffInvitation.updateMany({
            where: { tokenSha256, status: "PENDING" },
            data: { status: "EXPIRED" },
          });
        }
        if (mapped) {
          return mapped;
        }
        const detail = safeAccountDetail(error, input.password);
        return detail
          ? { status: "invalid", reason: `detail:${detail}` }
          : { status: "invalid", reason: "service" };
      }
    },

    async createBranchOperator(actorUserId, mainAgentId, subAgentId, idempotencyKey, input) {
      const branch = await prisma.subAgent.findUnique({
        where: { id: subAgentId },
        select: { id: true, mainAgentId: true, status: true },
      });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return { status: "not_found" };
      }
      if (branch.status !== "DRAFT" && branch.status !== "ACTIVE") {
        return { status: "inactive" };
      }
      const username = input.username.trim().toLowerCase();
      const email = `${username}@${platformUsernameDomain}`;
      const existing = await prisma.staffInvitation.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (existing.mainAgentId !== mainAgentId || existing.subAgentId !== subAgentId || existing.email !== email) {
          return { status: "conflict" };
        }
        const membership = existing.acceptedAppUserId
          ? await prisma.membership.findFirst({
              where: { appUserId: existing.acceptedAppUserId, subAgentId, role: "OPERATOR" },
              select: { id: true },
            })
          : null;
        return {
          status: "ok",
          value: { membershipId: membership?.id ?? "", username, replay: true },
        };
      }
      const tokenSha256 = createHash("sha256").update(input.token).digest("hex");
      try {
        const rows = await prisma.$queryRaw<Array<{ membership_id: string; sign_in_username: string }>>`
          SELECT membership_id, sign_in_username
          FROM app.create_branch_operator(
            ${actorUserId}::uuid,
            ${subAgentId}::uuid,
            ${input.name},
            ${username},
            ${input.password},
            ${tokenSha256},
            ${idempotencyKey}
          )
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        return {
          status: "ok",
          value: { membershipId: row.membership_id, username: row.sign_in_username, replay: false },
        };
      } catch (error) {
        if (errorText(error).includes("inactive_branch")) {
          return { status: "inactive" };
        }
        const mapped = invitedAccountFailure(error);
        if (mapped) {
          return mapped;
        }
        const detail = safeAccountDetail(error, input.password);
        return detail ? { status: "invalid", reason: `detail:${detail}` } : { status: "invalid", reason: "service" };
      }
    },

    async reissuePasswordLink(actorUserId, mainAgentId, subAgentId, membershipId, token) {
      const branch = await prisma.subAgent.findUnique({
        where: { id: subAgentId },
        select: { mainAgentId: true },
      });
      if (!branch || branch.mainAgentId !== mainAgentId) {
        return { status: "not_found" };
      }
      const tokenSha256 = createHash("sha256").update(token).digest("hex");
      try {
        const rows = await prisma.$queryRaw<Array<{ sign_in_username: string }>>`
          SELECT sign_in_username
          FROM app.reissue_password_link(
            ${actorUserId}::uuid,
            ${subAgentId}::uuid,
            ${membershipId}::uuid,
            ${tokenSha256}
          )
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        return { status: "ok", value: { username: row.sign_in_username } };
      } catch (error) {
        const mapped = invitedAccountFailure(error);
        if (mapped) {
          return mapped;
        }
        return { status: "invalid", reason: "service" };
      }
    },

    async updatePasswordFromLink(input) {
      const tokenSha256 = createHash("sha256").update(input.token).digest("hex");
      try {
        const rows = await prisma.$queryRaw<Array<{ sign_in_username: string }>>`
          SELECT sign_in_username
          FROM app.update_password_from_link(${tokenSha256}, ${input.password})
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        return { status: "ok", value: { username: row.sign_in_username } };
      } catch (error) {
        const mapped = invitedAccountFailure(error);
        if (mapped) {
          return mapped;
        }
        const detail = safeAccountDetail(error, input.password);
        return detail ? { status: "invalid", reason: `detail:${detail}` } : { status: "invalid", reason: "service" };
      }
    },
  };
}

async function staffRows(prisma: PrismaClient, subAgentId: string): Promise<StaffRow[]> {
  const [invitations, memberships] = await Promise.all([
    prisma.staffInvitation.findMany({
      where: { subAgentId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.membership.findMany({
      where: { subAgentId },
      include: { appUser: { select: { id: true, displayName: true, disabledAt: true } } },
    }),
  ]);
  const rows: StaffRow[] = invitations.map((invitation) => {
    const membership = memberships.find(
      (item) =>
        item.appUserId === invitation.acceptedAppUserId && item.role === invitation.membershipRole,
    );
    return {
      name: membership?.appUser.displayName || invitation.inviteeName || "",
      email: invitation.email,
      role: invitation.membershipRole ?? "",
      membershipStatus: membership
        ? membership.deactivatedAt || membership.appUser.disabledAt
          ? "DISABLED"
          : "ACTIVE"
        : "none",
      invitationStatus: `${invitation.status} · ${invitation.deliveryStatus}`,
      membershipId: membership?.id ?? "",
    };
  });
  for (const membership of memberships) {
    if (rows.some((row) => row.membershipId === membership.id)) {
      continue;
    }
    rows.push({
      name: membership.appUser.displayName,
      email: invitations.find((invitation) => invitation.acceptedAppUserId === membership.appUserId)?.email ?? "",
      role: membership.role,
      membershipStatus: membership.deactivatedAt || membership.appUser.disabledAt ? "DISABLED" : "ACTIVE",
      invitationStatus: "none",
      membershipId: membership.id,
    });
  }
  return rows;
}

async function pendingAdminInvite(
  db: PrismaClient | Prisma.TransactionClient,
  subAgentId: string,
) {
  return db.staffInvitation.findFirst({
    where: { subAgentId, membershipRole: "SUB_AGENT_ADMIN", status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });
}

async function ensureUser(
  db: PrismaClient | Prisma.TransactionClient,
  authUserId: string,
  displayName: string,
): Promise<{ id: string }> {
  const existing = await db.appUser.findUnique({ where: { authUserId }, select: { id: true } });
  if (existing) {
    return existing;
  }
  return db.appUser.create({
    data: { authUserId, displayName },
    select: { id: true },
  });
}

function issued(
  invitation: { id: string; email: string; status: string; deliveryStatus: string } | null,
  agentName: string,
  replay: boolean,
  token: string | null,
  branch?: BranchSummary,
): IssuedInvitation & { branch: BranchSummary } {
  return {
    invitationId: invitation?.id ?? "",
    token,
    email: invitation?.email ?? "",
    agentName,
    deliveryStatus: invitation?.deliveryStatus ?? "PENDING",
    replay,
    branch: branch ?? {
      id: "",
      code: "",
      name: agentName,
      status: "DRAFT",
      invitationStatus: invitationLabel(invitation),
      signInState: "none",
    },
  };
}

function summary(
  branch: { id: string; code: string; name: string; status: "DRAFT" | "ACTIVE" | "SUSPENDED" },
  invitation: { status: string; deliveryStatus: string } | null,
  signInState: BranchSummary["signInState"] = "none",
): BranchSummary {
  return {
    id: branch.id,
    code: branch.code,
    name: branch.name,
    status: branch.status,
    invitationStatus: invitationLabel(invitation),
    signInState,
  };
}

async function branchSignIns(
  db: PrismaClient | Prisma.TransactionClient,
  mainAgentId: string,
): Promise<Map<string, "temporary" | "ready">> {
  const memberships = await db.membership.findMany({
    where: {
      mainAgentId,
      role: { in: ["SUB_AGENT_ADMIN", "BRANCH_ADMIN"] },
      deactivatedAt: null,
      appUser: { disabledAt: null },
    },
    select: { subAgentId: true, appUser: { select: { mustChangePassword: true } } },
  });
  const states = new Map<string, "temporary" | "ready">();
  for (const membership of memberships) {
    const next = membership.appUser.mustChangePassword ? "temporary" : "ready";
    if (states.get(membership.subAgentId) !== "temporary") {
      states.set(membership.subAgentId, next);
    }
  }
  return states;
}

function provisionFailure(error: unknown): { status: "forbidden" | "conflict" | "invalid" | "not_found" | "inactive" } | undefined {
  const text = errorText(error);
  if (/\bP0001\b/.test(text) || /(^|\n)inactive($|\n)/.test(text)) {
    return { status: "inactive" };
  }
  if (/P0002|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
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

function invitedAccountFailure(
  error: unknown,
): { status: "forbidden" | "conflict" | "invalid" | "not_found" | "expired"; reason?: string } | undefined {
  const text = errorText(error);
  if (text.includes("password_too_long")) {
    return { status: "invalid", reason: "password_too_long" };
  }
  if (text.includes("password_empty")) {
    return { status: "invalid", reason: "password_empty" };
  }
  if (text.includes("username_invalid")) {
    return { status: "invalid", reason: "username" };
  }
  if (text.includes("username_taken")) {
    return { status: "conflict", reason: "username" };
  }
  if (text.includes("already_accepted")) {
    return { status: "conflict", reason: "accepted" };
  }
  if (text.includes("expired")) {
    return { status: "expired" };
  }
  if (/P0002|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
  if (/42501|\bforbidden\b/.test(text)) {
    return { status: "forbidden" };
  }
  if (text.includes("does not exist")) {
    return { status: "invalid", reason: "not_ready" };
  }
  return undefined;
}

function safeAccountDetail(error: unknown, password: string): string {
  const lines = errorText(error)
    .split("\n")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && (password.length === 0 || !part.includes(password)));
  const reported = lines.find((part) => part.toLowerCase().includes("message:"));
  const line = reported ?? lines.find((part) => !part.startsWith("Invalid `") && !part.startsWith("Raw query failed"));
  if (!line) {
    return "";
  }
  return line.replace(/^.*message:\s*/i, "").replace(/`/g, "").slice(0, 180);
}

function errorText(error: unknown): string {
  const parts: string[] = [];
  const visit = (current: unknown): void => {
    if (!current || typeof current !== "object" || parts.length > 12) {
      return;
    }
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

function invitationLabel(
  invitation: { status: string; deliveryStatus: string } | null | undefined,
): string {
  if (!invitation) {
    return "none";
  }
  return `${invitation.status} · ${invitation.deliveryStatus}`;
}

function invitationMatchesAccount(invitationEmail: string, authEmail: string): boolean {
  const invited = invitationEmail.trim().toLowerCase();
  const account = authEmail.trim().toLowerCase();
  return account === invited || account.endsWith(`@${platformUsernameDomain}`);
}

function parentCountry(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

function addressOf(source: {
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
}): BranchAddress {
  return {
    addressLine1: source.addressLine1 ?? "",
    addressLine2: source.addressLine2 ?? "",
    locality: source.locality ?? "",
    region: source.region ?? "",
    postalCode: source.postalCode ?? "",
    countryCode: (source.countryCode ?? "").trim(),
  };
}

function blank(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function canonical(value: CreateSubAgentInput): string {
  return JSON.stringify(value, Object.keys(value).sort());
}

const assignableStaffRoles = new Set(["MAIN_AGENT_ADMIN", "SUB_AGENT_ADMIN", "OPERATOR"]);

export function staffRoleDecision(input: {
  actorUserId: string;
  subjectUserId: string;
  currentRole: string;
  nextRole: string;
  branchScoped: boolean;
}): "keep" | "change" | "forbidden" {
  if (input.currentRole === "DOCUMENT_REVIEWER" || input.nextRole === "DOCUMENT_REVIEWER") {
    return input.nextRole === input.currentRole ? "keep" : "forbidden";
  }
  const next = canonicalStaffRole(input.nextRole);
  if (!assignableStaffRoles.has(next)) {
    return "forbidden";
  }
  if (input.branchScoped) {
    return input.currentRole === "OPERATOR" && next === "OPERATOR" ? "keep" : "forbidden";
  }
  if (canonicalStaffRole(input.currentRole) === next) {
    return "keep";
  }
  if (input.actorUserId === input.subjectUserId) {
    return "forbidden";
  }
  return "change";
}

function canonicalStaffRole(role: string): string {
  if (role === "MAIN_ADMIN") {
    return "MAIN_AGENT_ADMIN";
  }
  if (role === "BRANCH_ADMIN") {
    return "SUB_AGENT_ADMIN";
  }
  return role;
}

async function signInEmail(prisma: PrismaClient, authUserId: string): Promise<string> {
  if (!authUserId) {
    return "";
  }
  const rows = await prisma.$queryRaw<Array<{ email: string | null }>>`
    SELECT app.sign_in_email(${authUserId}::uuid) AS email
  `;
  return rows[0]?.email?.trim() ?? "";
}

function isUnique(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
