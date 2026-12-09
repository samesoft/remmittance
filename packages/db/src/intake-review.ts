import { PrismaClient } from "./generated/prisma/client";
import { customerFromIntake, type FormResult } from "./customer-forms";

export type IntakeMatch = {
  customerId: string;
  customerReference: string;
  matchedOn: "name" | "phone";
};

export type IntakeDifference = {
  fieldKey: string;
  confirmed: string | null;
  suggested: string | null;
  confidence: string | null;
  differs: boolean;
  uncertain: boolean;
};

export type IntakeDecision = {
  intakeId: string;
  operatorStatus: string;
  intakeRole: string;
  residenceCountry: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  answers: Record<string, string>;
  differences: IntakeDifference[];
  possibleMatches: IntakeMatch[];
  customerId: string | null;
  customerReference: string | null;
};

export type ApprovalReceipt = {
  intakeId: string;
  customerId: string;
  customerReference: string;
  replayed: boolean;
  copies: Array<{ captureId: string; objectKey: string; documentType: string; contentType: string; byteSize: number; sha256: string | null }>;
};

export type IntakeReviewRepository = {
  decision(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<IntakeDecision>>;
  approve(input: {
    actorUserId: string;
    membershipId: string;
    intakeId: string;
    resolution?: "same_person" | "different_person";
    customerId?: string;
  }): Promise<FormResult<ApprovalReceipt>>;
  attach(input: {
    actorUserId: string;
    customerId: string;
    captureId: string;
    objectKey: string;
    contentType: string;
    byteSize: number;
    sha256: string | null;
  }): Promise<FormResult<{ documentId: string }>>;
  correct(input: { actorUserId: string; membershipId: string; intakeId: string; reason: string }): Promise<FormResult<{ intakeId: string }>>;
  reject(input: { actorUserId: string; membershipId: string; intakeId: string; reason: string }): Promise<FormResult<{ intakeId: string }>>;
  purge(input: { actorUserId: string; membershipId: string }): Promise<FormResult<{ objectKeys: string[] }>>;
  restoreCorrection(intakeId: string): Promise<void>;
};

export function createIntakeReview(prisma: PrismaClient): IntakeReviewRepository {
  return {
    async decision(input) {
      const session = await visibleIntake(prisma, input.actorUserId, input.membershipId, input.intakeId);
      if (!session) {
        return { status: "not_found" };
      }
      return { status: "ok", value: await decisionView(prisma, session) };
    },

    async approve(input) {
      const session = await visibleIntake(prisma, input.actorUserId, input.membershipId, input.intakeId);
      if (!session) {
        return { status: "not_found" };
      }
      if (session.operatorStatus === "APPROVED" && session.customerId) {
        const customer = await prisma.customer.findUnique({ where: { id: session.customerId }, select: { customerReference: true } });
        await applyDraft(prisma, session, session.customerId);
        return {
          status: "ok",
          value: {
            intakeId: session.id,
            customerId: session.customerId,
            customerReference: customer?.customerReference ?? "",
            replayed: true,
            copies: await pendingCopies(prisma, session.id),
          },
        };
      }
      if (session.operatorStatus !== "SUBMITTED" || !session.firstName || !session.lastName) {
        return { status: "conflict", reason: "not_submitted" };
      }
      const matches = await possibleMatches(prisma, session);
      if (matches.length > 0 && input.resolution !== "same_person" && input.resolution !== "different_person") {
        return { status: "conflict", reason: "possible_match" };
      }
      let existingCustomerId: string | null = null;
      if (input.resolution === "same_person") {
        const chosen = matches.find((match) => match.customerId === input.customerId);
        if (!chosen) {
          return { status: "invalid", reason: "possible_match" };
        }
        existingCustomerId = chosen.customerId;
      }
      try {
        const saved = await customerFromIntake(prisma, session.id, input.actorUserId, existingCustomerId);
        await applyDraft(prisma, session, saved.customerId);
        await prisma.auditEvent.create({
          data: {
            mainAgentId: session.mainAgentId,
            actorUserId: input.actorUserId,
            action: "intake_approve",
            entityType: "customer_intake_session",
            entityId: session.id,
            metadata: { created: saved.created, resolution: input.resolution ?? "new" },
          },
        });
        return {
          status: "ok",
          value: {
            intakeId: session.id,
            customerId: saved.customerId,
            customerReference: saved.customerReference,
            replayed: !saved.created && session.customerId !== null,
            copies: await pendingCopies(prisma, session.id),
          },
        };
      } catch (error) {
        const text = error instanceof Error ? error.message : "";
        if (text.includes("not_found")) {
          return { status: "not_found" };
        }
        if (text.includes("residence_country_required")) {
          return { status: "invalid", reason: "field_required", field: "residenceCountry" };
        }
        throw error;
      }
    },

    async attach(input) {
      const capture = await prisma.intakeDocumentCapture.findUnique({ where: { id: input.captureId } });
      if (!capture || capture.customerDocumentId) {
        return capture?.customerDocumentId
          ? { status: "ok", value: { documentId: capture.customerDocumentId } }
          : { status: "not_found" };
      }
      const issuing = await issuingCountry(prisma, capture.intakeSessionId);
      const rows = await prisma.$queryRaw<Array<{ result: string }>>`
        SELECT app.intake_attach_document(
          ${input.actorUserId}::uuid,
          ${input.customerId}::uuid,
          ${capture.documentType},
          ${issuing},
          ${input.objectKey},
          ${input.contentType},
          ${input.byteSize}::bigint,
          ${input.sha256}
        ) AS result
      `;
      const documentId = rows[0]?.result;
      if (!documentId) {
        return { status: "invalid", reason: "invalid" };
      }
      await prisma.$executeRaw`
        UPDATE app.intake_document_captures
        SET customer_document_id = ${documentId}::uuid,
            retain_until = clock_timestamp(),
            bytes_deleted_at = clock_timestamp()
        WHERE id = ${capture.id}::uuid
      `;
      return { status: "ok", value: { documentId } };
    },

    async correct(input) {
      const session = await visibleIntake(prisma, input.actorUserId, input.membershipId, input.intakeId);
      if (!session || session.operatorStatus !== "SUBMITTED") {
        return { status: "not_found" };
      }
      if (!input.reason.trim()) {
        return { status: "invalid", reason: "reason_required" };
      }
      await prisma.customerIntakeSession.update({
        where: { id: session.id },
        data: { operatorStatus: "CORRECTION_REQUESTED" },
      });
      await prisma.auditEvent.create({
        data: {
          mainAgentId: session.mainAgentId,
          actorUserId: input.actorUserId,
          action: "intake_correction",
          entityType: "customer_intake_session",
          entityId: session.id,
          metadata: { reason: input.reason.trim().slice(0, 200) },
        },
      });
      return { status: "ok", value: { intakeId: session.id } };
    },

    async reject(input) {
      const session = await visibleIntake(prisma, input.actorUserId, input.membershipId, input.intakeId);
      if (!session || (session.operatorStatus !== "SUBMITTED" && session.operatorStatus !== "CORRECTION_REQUESTED")) {
        return { status: "not_found" };
      }
      if (!input.reason.trim()) {
        return { status: "invalid", reason: "reason_required" };
      }
      await prisma.customerIntakeSession.update({
        where: { id: session.id },
        data: { operatorStatus: "REJECTED" },
      });
      await prisma.$executeRaw`
        UPDATE app.intake_document_captures
        SET retain_until = clock_timestamp() + interval '14 days'
        WHERE intake_session_id = ${session.id}::uuid
          AND retain_until IS NULL
      `;
      await prisma.auditEvent.create({
        data: {
          mainAgentId: session.mainAgentId,
          actorUserId: input.actorUserId,
          action: "intake_reject",
          entityType: "customer_intake_session",
          entityId: session.id,
          metadata: { reason: input.reason.trim().slice(0, 200) },
        },
      });
      return { status: "ok", value: { intakeId: session.id } };
    },

    async purge(input) {
      const operator = await prisma.membership.findFirst({
        where: { id: input.membershipId, appUserId: input.actorUserId, role: "OPERATOR", deactivatedAt: null },
        select: { id: true },
      });
      if (!operator) {
        return { status: "not_found" };
      }
      const due = await prisma.$queryRaw<Array<{ id: string; object_key: string; intake_session_id: string }>>`
        SELECT c.id, c.object_key, c.intake_session_id
        FROM app.intake_document_captures c
        JOIN app.customer_intake_sessions s ON s.id = c.intake_session_id
        WHERE c.bytes_deleted_at IS NULL
          AND c.retain_until IS NOT NULL
          AND c.retain_until <= clock_timestamp()
          AND s.created_by = ${input.actorUserId}::uuid
          AND s.membership_id = ${operator.id}::uuid
      `;
      const keys = due.map((row) => row.object_key.trim());
      if (due.length > 0) {
        await prisma.intakeExtractionField.updateMany({
          where: { intakeSessionId: { in: due.map((row) => row.intake_session_id) } },
          data: { suggestedValue: null, confirmedValue: null },
        });
        await prisma.intakeDocumentCapture.updateMany({
          where: { id: { in: due.map((row) => row.id) } },
          data: { bytesDeletedAt: new Date() },
        });
      }
      return { status: "ok", value: { objectKeys: keys } };
    },

    async restoreCorrection(intakeId) {
      await prisma.customerIntakeSession.updateMany({
        where: {
          id: intakeId,
          status: "DRAFT",
          operatorStatus: { in: ["SENT", "NOT_SENT", "IN_PROGRESS", "CORRECTION_REQUESTED"] },
        },
        data: { operatorStatus: "CORRECTION_REQUESTED" },
      });
    },
  };
}

async function visibleIntake(
  prisma: PrismaClient,
  actorUserId: string,
  membershipId: string,
  intakeId: string,
) {
  const session = await prisma.customerIntakeSession.findUnique({
    where: { id: intakeId },
    include: { answers: true, extractionFields: true },
  });
  if (!session) {
    return null;
  }
  const owner = session.createdById === actorUserId && session.membershipId === membershipId;
  const grant = await prisma.intakeReviewGrant.findUnique({
    where: { mainAgentId_appUserId: { mainAgentId: session.mainAgentId, appUserId: actorUserId } },
    select: { id: true },
  });
  if (!owner && !grant) {
    return null;
  }
  return session;
}

async function decisionView(
  prisma: PrismaClient,
  session: {
    id: string;
    mainAgentId: string;
    operatorStatus: string;
    intakeRole: string;
    residenceCountry: string | null;
    firstName: string | null;
    middleName: string | null;
    lastName: string | null;
    pendingE164: string | null;
    customerId: string | null;
    answers: Array<{ fieldKey: string; valueText: string }>;
    extractionFields: Array<{ fieldKey: string; suggestedValue: string | null; confirmedValue: string | null; confidence: string }>;
  },
): Promise<IntakeDecision> {
  const answers = Object.fromEntries(session.answers.map((answer) => [answer.fieldKey, answer.valueText]));
  const confirmedByField: Record<string, string | null> = {
    given_names: session.firstName,
    surname: session.lastName,
    date_of_birth: answers.date_of_birth ?? null,
  };
  const differences = session.extractionFields.filter((field) => field.fieldKey !== "document_number").map((field) => {
    const confirmed = confirmedByField[field.fieldKey] ?? field.confirmedValue;
    return {
      fieldKey: field.fieldKey,
      confirmed,
      suggested: field.confidence === "low" || field.confidence === "ambiguous" ? null : field.suggestedValue,
      confidence: field.confidence,
      differs: Boolean(field.suggestedValue && confirmed && field.suggestedValue !== confirmed),
      uncertain: field.confidence !== "high",
    };
  });
  const customer = session.customerId
    ? await prisma.customer.findUnique({ where: { id: session.customerId }, select: { customerReference: true } })
    : null;
  return {
    intakeId: session.id,
    operatorStatus: session.operatorStatus,
    intakeRole: session.intakeRole,
    residenceCountry: session.residenceCountry?.trim() ?? "",
    firstName: session.firstName,
    middleName: session.middleName,
    lastName: session.lastName,
    answers,
    differences,
    possibleMatches: session.customerId ? [] : await possibleMatches(prisma, session),
    customerId: session.customerId,
    customerReference: customer?.customerReference ?? null,
  };
}

async function possibleMatches(
  prisma: PrismaClient,
  session: { mainAgentId: string; firstName: string | null; lastName: string | null; pendingE164: string | null },
): Promise<IntakeMatch[]> {
  const matches: IntakeMatch[] = [];
  if (session.firstName && session.lastName) {
    const named = await prisma.customer.findMany({
      where: { mainAgentId: session.mainAgentId, givenName: session.firstName, familyName: session.lastName },
      select: { id: true, customerReference: true },
      take: 5,
    });
    for (const customer of named) {
      matches.push({ customerId: customer.id, customerReference: customer.customerReference, matchedOn: "name" });
    }
  }
  if (session.pendingE164) {
    const phones = await prisma.customerMobileAssignment.findMany({
      where: { mainAgentId: session.mainAgentId, e164: session.pendingE164, endedAt: null },
      select: { customer: { select: { id: true, customerReference: true } } },
      take: 5,
    });
    for (const phone of phones) {
      if (!matches.some((match) => match.customerId === phone.customer.id)) {
        matches.push({ customerId: phone.customer.id, customerReference: phone.customer.customerReference, matchedOn: "phone" });
      }
    }
  }
  return matches;
}

async function pendingCopies(prisma: PrismaClient, intakeId: string) {
  const captures = await prisma.intakeDocumentCapture.findMany({
    where: { intakeSessionId: intakeId, customerDocumentId: null, quality: "ACCEPTED", scanStatus: "CLEAN" },
  });
  return captures.map((capture) => ({
    captureId: capture.id,
    objectKey: capture.objectKey.trim(),
    documentType: capture.documentType,
    contentType: capture.contentType,
    byteSize: Number(capture.byteSize),
    sha256: capture.sha256?.trim() ?? null,
  }));
}

async function applyDraft(
  prisma: PrismaClient,
  session: { createdById: string; remittanceId: string | null; intakeRole: string },
  customerId: string,
): Promise<void> {
  if (!session.remittanceId) {
    return;
  }
  await prisma.$executeRaw`
    SELECT app.intake_apply_customer_to_draft(
      ${session.createdById}::uuid,
      ${session.remittanceId}::uuid,
      ${customerId}::uuid,
      ${session.intakeRole}
    )
  `;
}

async function issuingCountry(prisma: PrismaClient, intakeId: string): Promise<string> {
  const field = await prisma.intakeExtractionField.findUnique({
    where: { intakeSessionId_fieldKey: { intakeSessionId: intakeId, fieldKey: "issuing_country" } },
  });
  const recorded = field?.confirmedValue || (field?.confidence === "high" ? field.suggestedValue : null);
  if (recorded && /^[A-Za-z]{2}$/.test(recorded)) {
    return recorded.toUpperCase();
  }
  const session = await prisma.customerIntakeSession.findUnique({ where: { id: intakeId }, select: { residenceCountry: true } });
  return session?.residenceCountry?.trim() || "US";
}
