import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "./generated/prisma/client";
import { writeIntake, type FormResult, type IntakeView, type IntakeWrite } from "./customer-forms";

export type IssuedLink = {
  invitationId: string;
  intakeId: string;
  secret: string;
  businessName: string;
  toE164: string;
};

export type OperatorIntake = {
  id: string;
  captureMode: string;
  operatorStatus: string;
  deliveryStatus: string | null;
  intakeRole: string;
  residenceCountry: string;
  residenceRegion: string | null;
  formVersionId: string;
  remittanceId: string | null;
  needsOperatorReview: boolean;
  customerName: string | null;
  customerReference: string | null;
  updatedAt: string;
};

export type PublicIntake = {
  submitted: boolean;
  replayed: boolean;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  mobile: string | null;
  residenceCountry: string | null;
  residenceRegion: string | null;
  intakeRole: string;
  fields: IntakeView["fields"];
  answers: Record<string, string>;
};

export type IntakeLinkRepository = {
  list(input: { actorUserId: string; membershipId: string }): Promise<FormResult<OperatorIntake[]>>;
  issue(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<IssuedLink>>;
  recordDelivery(input: { invitationId: string; status: "SENT" | "FAILED" }): Promise<void>;
  cancel(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<OperatorIntake>>;
  switchToDevice(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<OperatorIntake>>;
  exchange(secret: string): Promise<FormResult<{ browserToken: string; intake: PublicIntake }>>;
  readPublic(browserToken: string): Promise<FormResult<PublicIntake>>;
  savePublic(browserToken: string, input: PublicWrite): Promise<FormResult<PublicIntake>>;
  submitPublic(browserToken: string, input: PublicWrite): Promise<FormResult<PublicIntake>>;
  browserIntake(browserToken: string): Promise<{ intakeId: string; writable: boolean } | null>;
};

type PublicWrite = {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  mobile?: string | null;
  residenceCountry?: string | null;
  answers?: Record<string, string>;
};

type OpenBrowser = {
  intakeId: string;
  closed: boolean;
  submitted: boolean;
};

export function createIntakeLinks(prisma: PrismaClient): IntakeLinkRepository {
  return {
    async list(input) {
      const operator = await operatorScope(prisma, input.actorUserId, input.membershipId);
      if (!operator) {
        return { status: "forbidden" };
      }
      await expireInvitations(prisma, operator.mainAgentId);
      const rows = await prisma.customerIntakeSession.findMany({
        where: { membershipId: operator.id, createdById: input.actorUserId },
        include: { customer: { select: { customerReference: true } } },
        orderBy: { createdAt: "desc" },
      });
      return { status: "ok", value: rows.map(operatorView) };
    },

    async issue(input) {
      const operator = await operatorScope(prisma, input.actorUserId, input.membershipId);
      if (!operator) {
        return { status: "forbidden" };
      }
      const session = await prisma.customerIntakeSession.findFirst({
        where: {
          id: input.intakeId,
          membershipId: operator.id,
          createdById: input.actorUserId,
          captureMode: "WHATSAPP",
          status: "DRAFT",
        },
      });
      if (!session || session.operatorStatus === "CANCELLED" || session.operatorStatus === "EXPIRED") {
        return { status: "not_found" };
      }
      if (!session.whatsappConsentAt || !session.whatsappE164) {
        return { status: "invalid", reason: "consent_required", field: "consent" };
      }
      const secret = randomBytes(32).toString("base64url");
      const tokenSha256 = sha256(secret);
      const company = await prisma.platformCompany.findFirst({ select: { legalName: true } });
      const invitation = await prisma.$transaction(async (tx) => {
        await tx.customerIntakeInvitation.updateMany({
          where: { intakeSessionId: session.id, status: "ACTIVE" },
          data: { status: "SUPERSEDED" },
        });
        await tx.customerIntakeBrowserSession.updateMany({
          where: { intakeSessionId: session.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        const created = await tx.customerIntakeInvitation.create({
          data: {
            intakeSessionId: session.id,
            tokenSha256,
            status: "ACTIVE",
            expiresAt: new Date(),
            scope: {
              intakeSessionId: session.id,
              mainAgentId: session.mainAgentId,
              membershipId: session.membershipId,
              intakeRole: session.intakeRole,
              formVersionId: session.formVersionId,
            },
          },
        });
        await tx.$executeRaw`
          UPDATE app.customer_intake_invitations
          SET expires_at = clock_timestamp() + interval '24 hours'
          WHERE id = ${created.id}::uuid
        `;
        return created;
      });
      await prisma.auditEvent.create({
        data: {
          mainAgentId: session.mainAgentId,
          actorUserId: input.actorUserId,
          action: "intake_link_issue",
          entityType: "customer_intake_session",
          entityId: session.id,
          metadata: { invitationId: invitation.id },
        },
      });
      return {
        status: "ok",
        value: {
          invitationId: invitation.id,
          intakeId: session.id,
          secret,
          businessName: company?.legalName?.trim() || "Remittance service",
          toE164: session.whatsappE164,
        },
      };
    },

    async recordDelivery(input) {
      const invitation = await prisma.customerIntakeInvitation.findUnique({
        where: { id: input.invitationId },
        select: { intakeSessionId: true, status: true },
      });
      if (!invitation || invitation.status !== "ACTIVE") {
        return;
      }
      await prisma.customerIntakeSession.update({
        where: { id: invitation.intakeSessionId },
        data: {
          providerDeliveryStatus: input.status,
          operatorStatus: input.status === "SENT" ? "SENT" : "NOT_SENT",
        },
      });
    },

    async cancel(input) {
      return closeLink(prisma, input, "CANCELLED");
    },

    async switchToDevice(input) {
      const operator = await operatorScope(prisma, input.actorUserId, input.membershipId);
      if (!operator) {
        return { status: "forbidden" };
      }
      const session = await ownedDraft(prisma, operator.id, input.actorUserId, input.intakeId);
      if (!session) {
        return { status: "not_found" };
      }
      await revokeActive(prisma, session.id, "REVOKED");
      const updated = await prisma.customerIntakeSession.update({
        where: { id: session.id },
        data: { captureMode: "DEVICE", operatorStatus: "IN_PROGRESS" },
      });
      return { status: "ok", value: operatorView(updated) };
    },

    async exchange(secret) {
      const tokenSha256 = sha256(secret);
      const rows = await prisma.$queryRaw<Array<{ id: string; intake_id: string; status: string; closed: boolean; submitted: boolean }>>`
        SELECT i.id, i.intake_session_id AS intake_id, i.status,
               (i.status <> 'ACTIVE' OR i.expires_at <= clock_timestamp()) AS closed,
               (s.status = 'SUBMITTED' OR s.operator_status IN ('SUBMITTED', 'APPROVED', 'REJECTED')) AS submitted
        FROM app.customer_intake_invitations i
        JOIN app.customer_intake_sessions s ON s.id = i.intake_session_id
        WHERE i.token_sha256 = ${tokenSha256}
      `;
      const invitation = rows[0];
      if (!invitation) {
        return { status: "invalid", reason: "invalid_invitation" };
      }
      if (invitation.closed && invitation.status === "ACTIVE") {
        await prisma.customerIntakeInvitation.update({ where: { id: invitation.id }, data: { status: "EXPIRED" } });
        await prisma.customerIntakeSession.updateMany({
          where: { id: invitation.intake_id, status: "DRAFT", operatorStatus: { in: ["NOT_SENT", "SENT", "IN_PROGRESS"] } },
          data: { operatorStatus: "EXPIRED" },
        });
        return { status: "invalid", reason: "invalid_invitation" };
      }
      if (invitation.closed) {
        return { status: "invalid", reason: "invalid_invitation" };
      }
      const browserToken = randomBytes(32).toString("base64url");
      await prisma.$transaction(async (tx) => {
        await tx.customerIntakeBrowserSession.updateMany({
          where: { intakeSessionId: invitation.intake_id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        const browser = await tx.customerIntakeBrowserSession.create({
          data: {
            intakeSessionId: invitation.intake_id,
            invitationId: invitation.id,
            tokenSha256: sha256(browserToken),
            expiresAt: new Date(),
          },
        });
        await tx.$executeRaw`
          UPDATE app.customer_intake_browser_sessions
          SET expires_at = clock_timestamp() + interval '15 minutes'
          WHERE id = ${browser.id}::uuid
        `;
        if (!invitation.submitted) {
          await tx.intakeExtractionField.deleteMany({ where: { intakeSessionId: invitation.intake_id } });
          await tx.intakeDocumentCapture.deleteMany({
            where: { intakeSessionId: invitation.intake_id, customerDocumentId: null },
          });
          await tx.customerIntakeSession.updateMany({
            where: { id: invitation.intake_id, status: "DRAFT", operatorStatus: { in: ["NOT_SENT", "SENT"] } },
            data: { operatorStatus: "IN_PROGRESS" },
          });
        }
      });
      const intake = await publicIntake(prisma, invitation.intake_id, false);
      if (!intake) {
        return { status: "invalid", reason: "invalid_invitation" };
      }
      return { status: "ok", value: { browserToken, intake } };
    },

    async readPublic(browserToken) {
      const open = await openBrowser(prisma, browserToken);
      if (!open || (open.closed && !open.submitted)) {
        return { status: "invalid", reason: "invalid_invitation" };
      }
      const intake = await publicIntake(prisma, open.intakeId, false);
      return intake ? { status: "ok", value: intake } : { status: "invalid", reason: "invalid_invitation" };
    },

    async savePublic(browserToken, input) {
      return writePublic(prisma, browserToken, input, false);
    },

    async submitPublic(browserToken, input) {
      return writePublic(prisma, browserToken, input, true);
    },

    async browserIntake(browserToken) {
      const open = await openBrowser(prisma, browserToken);
      if (!open || (open.closed && !open.submitted)) {
        return null;
      }
      return { intakeId: open.intakeId, writable: !open.closed && !open.submitted };
    },
  };
}

async function writePublic(
  prisma: PrismaClient,
  browserToken: string,
  input: PublicWrite,
  submit: boolean,
): Promise<FormResult<PublicIntake>> {
  const open = await openBrowser(prisma, browserToken);
  if (!open || (open.closed && !open.submitted)) {
    return { status: "invalid", reason: "invalid_invitation" };
  }
  if (open.submitted) {
    const intake = await publicIntake(prisma, open.intakeId, true);
    if (!intake) {
      return { status: "invalid", reason: "invalid_invitation" };
    }
    return submit ? { status: "ok", value: intake } : { status: "conflict", reason: "immutable" };
  }
  const session = await prisma.customerIntakeSession.findUnique({
    where: { id: open.intakeId },
    select: { createdById: true, membershipId: true },
  });
  if (!session) {
    return { status: "invalid", reason: "invalid_invitation" };
  }
  const written = await writeIntake(prisma, {
    actorUserId: session.createdById,
    membershipId: session.membershipId,
    intakeId: open.intakeId,
    ...input,
    markInProgress: true,
  } satisfies IntakeWrite, submit);
  if (written.status !== "ok") {
    return written;
  }
  return { status: "ok", value: toPublic(written.value, false) };
}

async function closeLink(
  prisma: PrismaClient,
  input: { actorUserId: string; membershipId: string; intakeId: string },
  operatorStatus: "CANCELLED",
): Promise<FormResult<OperatorIntake>> {
  const operator = await operatorScope(prisma, input.actorUserId, input.membershipId);
  if (!operator) {
    return { status: "forbidden" };
  }
  const session = await ownedDraft(prisma, operator.id, input.actorUserId, input.intakeId);
  if (!session) {
    return { status: "not_found" };
  }
  await revokeActive(prisma, session.id, "REVOKED");
  const updated = await prisma.customerIntakeSession.update({
    where: { id: session.id },
    data: { operatorStatus },
  });
  return { status: "ok", value: operatorView(updated) };
}

async function revokeActive(prisma: PrismaClient, intakeId: string, status: "REVOKED" | "SUPERSEDED"): Promise<void> {
  await prisma.customerIntakeInvitation.updateMany({
    where: { intakeSessionId: intakeId, status: "ACTIVE" },
    data: { status },
  });
  await prisma.customerIntakeBrowserSession.updateMany({
    where: { intakeSessionId: intakeId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

async function expireInvitations(prisma: PrismaClient, mainAgentId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE app.customer_intake_invitations i
    SET status = 'EXPIRED'
    FROM app.customer_intake_sessions s
    WHERE s.id = i.intake_session_id
      AND s.main_agent_id = ${mainAgentId}::uuid
      AND i.status = 'ACTIVE'
      AND i.expires_at <= clock_timestamp()
  `;
  await prisma.$executeRaw`
    UPDATE app.customer_intake_sessions s
    SET operator_status = 'EXPIRED'
    WHERE s.main_agent_id = ${mainAgentId}::uuid
      AND s.status = 'DRAFT'
      AND s.operator_status IN ('NOT_SENT', 'SENT', 'IN_PROGRESS')
      AND EXISTS (
        SELECT 1 FROM app.customer_intake_invitations i
        WHERE i.intake_session_id = s.id
          AND i.status = 'EXPIRED'
          AND i.expires_at <= clock_timestamp()
      )
      AND NOT EXISTS (
        SELECT 1 FROM app.customer_intake_invitations i
        WHERE i.intake_session_id = s.id AND i.status = 'ACTIVE'
      )
  `;
  await prisma.$executeRaw`
    UPDATE app.intake_document_captures c
    SET retain_until = clock_timestamp() + interval '14 days'
    FROM app.customer_intake_sessions s
    WHERE c.intake_session_id = s.id
      AND s.main_agent_id = ${mainAgentId}::uuid
      AND s.operator_status = 'EXPIRED'
      AND c.retain_until IS NULL
  `;
}

async function openBrowser(prisma: PrismaClient, browserToken: string): Promise<OpenBrowser | null> {
  const rows = await prisma.$queryRaw<Array<{ intake_id: string; closed: boolean; submitted: boolean }>>`
    SELECT s.id AS intake_id,
           (
             b.revoked_at IS NOT NULL
             OR b.expires_at <= clock_timestamp()
             OR i.status <> 'ACTIVE'
             OR i.expires_at <= clock_timestamp()
             OR s.operator_status IN ('CANCELLED', 'EXPIRED')
           ) AS closed,
           (s.status = 'SUBMITTED' OR s.operator_status IN ('SUBMITTED', 'APPROVED', 'REJECTED')) AS submitted
    FROM app.customer_intake_browser_sessions b
    JOIN app.customer_intake_invitations i ON i.id = b.invitation_id
    JOIN app.customer_intake_sessions s ON s.id = b.intake_session_id
    WHERE b.token_sha256 = ${sha256(browserToken)}
  `;
  const row = rows[0];
  if (!row) {
    return null;
  }
  return { intakeId: row.intake_id, closed: row.closed, submitted: row.submitted };
}

async function publicIntake(prisma: PrismaClient, intakeId: string, replayed: boolean): Promise<PublicIntake | null> {
  const row = await prisma.customerIntakeSession.findUnique({
    where: { id: intakeId },
    include: { answers: true, formVersion: { include: { fields: { orderBy: { sortOrder: "asc" } }, documents: true } } },
  });
  if (!row) {
    return null;
  }
  const answers = Object.fromEntries(row.answers.map((answer) => [answer.fieldKey, answer.valueText]));
  return {
    submitted: row.status === "SUBMITTED" || row.operatorStatus === "SUBMITTED" || row.operatorStatus === "APPROVED",
    replayed,
    firstName: row.firstName,
    middleName: row.middleName,
    lastName: row.lastName,
    mobile: row.pendingE164 ?? row.whatsappE164,
    residenceCountry: row.residenceCountry?.trim() ?? "",
    residenceRegion: row.residenceRegion,
    intakeRole: row.intakeRole,
    answers,
    fields: row.formVersion.fields.map((field) => ({
      fieldKey: field.fieldKey,
      label: field.label,
      requirement: field.requirement,
      sortOrder: field.sortOrder,
      conditionField: field.conditionField,
      conditionEquals: field.conditionEquals,
      effectiveRequirement: field.requirement === "HIDDEN"
        ? "hidden"
        : field.requirement === "OPTIONAL"
          ? "optional"
          : field.requirement === "REQUIRED"
            ? "required"
            : answers[field.conditionField ?? ""] === field.conditionEquals
              ? "required"
              : "hidden",
    })),
  };
}

function toPublic(view: IntakeView, replayed: boolean): PublicIntake {
  return {
    submitted: view.status === "SUBMITTED" || view.operatorStatus === "SUBMITTED" || view.operatorStatus === "APPROVED",
    replayed,
    firstName: view.firstName,
    middleName: view.middleName,
    lastName: view.lastName,
    mobile: view.mobile,
    residenceCountry: view.residenceCountry,
    residenceRegion: view.residenceRegion,
    intakeRole: view.intakeRole,
    fields: view.fields,
    answers: view.answers,
  };
}

function operatorView(row: {
  id: string;
  captureMode: string;
  operatorStatus: string;
  providerDeliveryStatus: string | null;
  intakeRole: string;
  residenceCountry: string | null;
  residenceRegion: string | null;
  formVersionId: string;
  remittanceId: string | null;
  needsOperatorReview: boolean;
  status: string;
  firstName: string | null;
  lastName: string | null;
  createdAt: Date;
  submittedAt: Date | null;
  customer?: { customerReference: string } | null;
}): OperatorIntake {
  const name = [row.firstName, row.lastName].filter((part) => part && part.trim().length > 0).join(" ");
  return {
    id: row.id,
    captureMode: row.captureMode,
    operatorStatus: row.status === "SUBMITTED" ? "SUBMITTED" : row.operatorStatus,
    deliveryStatus: row.providerDeliveryStatus,
    intakeRole: row.intakeRole,
    residenceCountry: row.residenceCountry?.trim() ?? "",
    residenceRegion: row.residenceRegion,
    formVersionId: row.formVersionId,
    remittanceId: row.remittanceId,
    needsOperatorReview: row.needsOperatorReview,
    customerName: name.length > 0 ? name : null,
    customerReference: row.customer?.customerReference ?? null,
    updatedAt: (row.submittedAt ?? row.createdAt).toISOString(),
  };
}

async function operatorScope(prisma: PrismaClient, actorUserId: string, membershipId: string) {
  return prisma.membership.findFirst({
    where: {
      id: membershipId,
      appUserId: actorUserId,
      role: "OPERATOR",
      deactivatedAt: null,
      appUser: { is: { disabledAt: null } },
      mainAgent: { is: { deactivatedAt: null } },
      subAgent: { is: { deactivatedAt: null } },
    },
    select: { id: true, mainAgentId: true },
  });
}

async function ownedDraft(prisma: PrismaClient, membershipId: string, actorUserId: string, intakeId: string) {
  return prisma.customerIntakeSession.findFirst({
    where: { id: intakeId, membershipId, createdById: actorUserId, status: "DRAFT" },
  });
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
