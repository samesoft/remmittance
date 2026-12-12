import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "./generated/prisma/client";
import { errorText, mapFinanceError, type FinanceResult } from "./finance";
import { receiverPlaceIsListed, recordReceiverPlace } from "./receiver-place";

export type TransferDraft = {
  id: string;
  transferReference: string;
  status: string;
  replayed?: boolean;
};

export type TransferRepository = {
  draft(input: {
    actorUserId: string;
    senderCustomerId: string;
    receiverCustomerId: string;
    sourceAmountMinor: number;
    feeMinor: number;
    idempotencyKey: string;
    destinationCountry?: string;
    destinationCity?: string;
  }): Promise<FinanceResult<TransferDraft>>;
  readDraft(input: { actorUserId: string; remittanceId: string }): Promise<FinanceResult<Record<string, unknown>>>;
  review(input: { actorUserId: string; remittanceId: string }): Promise<FinanceResult<Record<string, unknown>>>;
  commit(input: {
    actorUserId: string;
    remittanceId: string;
    idempotencyKey: string;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  cancel(input: {
    actorUserId: string;
    remittanceId: string;
    idempotencyKey: string;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  submit(input: {
    actorUserId: string;
    remittanceId: string;
    idempotencyKey: string;
    confirmReview?: boolean;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  previewLimit(input: {
    actorUserId: string;
    senderCustomerId: string;
    sourceAmountMinor: number;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  readLimitEvaluation(input: {
    actorUserId: string;
    remittanceId: string;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  claim(input: { actorUserId: string; remittanceId: string }): Promise<FinanceResult<Record<string, unknown>>>;
  recordAttempt(input: {
    actorUserId: string;
    remittanceId: string;
    outcome: "accepted" | "rejected" | "unknown";
  }): Promise<FinanceResult<Record<string, unknown>>>;
  previewPayout(input: { actorUserId: string; transferKey: string }): Promise<FinanceResult<Record<string, unknown>>>;
  openReceiverDocument(input: {
    actorUserId: string;
    transferKey: string;
    documentType: string;
    issuingCountry: string;
    issueDate?: string;
    expiryDate?: string;
    fileName: string;
    contentType: string;
    byteSize: number;
    documentNumber?: string;
    givenName: string;
    middleName: string | null;
    familyName: string;
  }): Promise<FinanceResult<{ documentId: string; uploadToken: string; expiresAt: string }>>;
  openPayoutOtp(input: {
    actorUserId: string;
    transferKey: string;
    e164: string;
    codeHash: string;
  }): Promise<FinanceResult<{ expiresAt: string }>>;
  voidPayoutOtp(input: { actorUserId: string; transferKey: string; codeHash: string }): Promise<FinanceResult<{ voided: true }>>;
  performPayout(input: {
    actorUserId: string;
    transferKey: string;
    codeHash?: string;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  applyCallback(input: {
    idempotencyKey: string;
    eventId: string;
    outcome: "succeeded" | "failed" | "unknown";
    amountMinor: number;
  }): Promise<FinanceResult<Record<string, unknown>>>;
  reconciliation(input: { actorUserId: string }): Promise<FinanceResult<Record<string, unknown>[]>>;
};

function jsonValue<T>(value: T | string | undefined): T | undefined {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value;
}

async function call<T>(run: () => Promise<T | undefined>): Promise<FinanceResult<T>> {
  try {
    const value = await run();
    if (value === undefined) {
      return { status: "invalid" };
    }
    return { status: "ok", value };
  } catch (error) {
    const text = errorText(error);
    if (text.includes("issuer_setup_required")) {
      return { status: "conflict", reason: "issuer_setup_required" };
    }
    if (text.includes("receiver_document_on_file")) {
      return { status: "conflict", reason: "receiver_document_on_file" };
    }
    if (text.includes("receiver_document_required")) {
      return { status: "conflict", reason: "receiver_document_required" };
    }
    if (text.includes("payout_already_recorded")) {
      return { status: "conflict", reason: "payout_already_recorded" };
    }
    if (text.includes("payout_otp_invalid")) {
      return { status: "conflict", reason: "payout_otp_invalid" };
    }
    if (text.includes("payout_otp_wait")) {
      return { status: "conflict", reason: "payout_otp_wait" };
    }
    if (text.includes("payout_otp_required")) {
      return { status: "conflict", reason: "payout_otp_required" };
    }
    if (text.includes("customer_number_mismatch")) {
      return { status: "conflict", reason: "customer_number_mismatch" };
    }
    if (text.includes("payout_otp_off")) {
      return { status: "invalid", reason: "payout_otp_off" };
    }
    if (text.includes("issuer_not_approved")) {
      return { status: "conflict", reason: "issuer_not_approved" };
    }
    if (text.includes("invalid purpose")) {
      return { status: "invalid", reason: "invalid_purpose" };
    }
    const mapped = mapFinanceError(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

const payoutUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const payoutReference = /^TRF-[0-9a-f]{12}$/i;

async function resolvePayoutRemittance(prisma: PrismaClient, actorUserId: string, transferKey: string): Promise<string | null> {
  const key = transferKey.trim();
  if (payoutUuid.test(key)) {
    return key;
  }
  if (!payoutReference.test(key)) {
    return null;
  }
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT r.id::text AS id
    FROM app.remittances r
    WHERE upper(r.transfer_reference) = upper(${key})
      AND (
        EXISTS (
          SELECT 1
          FROM app.memberships m
          JOIN app.app_users u ON u.id = m.app_user_id
          JOIN app.sub_agents s ON s.id = m.sub_agent_id AND s.main_agent_id = m.main_agent_id
          JOIN app.main_agents t ON t.id = m.main_agent_id
          WHERE m.app_user_id = ${actorUserId}::uuid
            AND m.main_agent_id = r.main_agent_id
            AND m.role = 'OPERATOR'
            AND m.deactivated_at IS NULL
            AND u.disabled_at IS NULL
            AND s.deactivated_at IS NULL
            AND t.deactivated_at IS NULL
        )
        OR EXISTS (
          SELECT 1
          FROM app.memberships m
          JOIN app.app_users u ON u.id = m.app_user_id
          JOIN app.sub_agents s ON s.id = m.sub_agent_id AND s.main_agent_id = m.main_agent_id
          JOIN app.main_agents t ON t.id = m.main_agent_id
          WHERE m.app_user_id = ${actorUserId}::uuid
            AND m.role = 'OPERATOR'
            AND m.deactivated_at IS NULL
            AND u.disabled_at IS NULL
            AND s.deactivated_at IS NULL
            AND t.deactivated_at IS NULL
            AND nullif(btrim(r.destination_city), '') IS NOT NULL
            AND nullif(btrim(r.destination_country), '') IS NOT NULL
            AND lower(btrim(s.locality)) = lower(btrim(r.destination_city))
            AND upper(btrim(s.country_code)) = upper(btrim(r.destination_country))
        )
      )
    LIMIT 2
  `;
  return rows.length === 1 ? rows[0]?.id ?? null : null;
}

export function createTransfers(prisma: PrismaClient): TransferRepository {
  return {
    async draft(input) {
      if ((input.destinationCountry || input.destinationCity) && !(await receiverPlaceIsListed(prisma, input.destinationCountry ?? "", input.destinationCity ?? ""))) {
        return { status: "invalid" };
      }
      const result = await call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: TransferDraft | string }>>`
          SELECT app.transfer_draft(
            ${input.actorUserId}::uuid,
            ${input.senderCustomerId}::uuid,
            ${input.receiverCustomerId}::uuid,
            ${input.sourceAmountMinor}::bigint,
            ${input.feeMinor}::bigint,
            ${input.idempotencyKey}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
      if (result.status !== "ok" || !input.destinationCountry || !input.destinationCity) {
        return result;
      }
      const recorded = await recordReceiverPlace(prisma, {
        actorUserId: input.actorUserId,
        remittanceId: result.value.id,
        country: input.destinationCountry,
        city: input.destinationCity,
      });
      return recorded ? result : { status: "invalid" };
    },
    readDraft(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_read_draft(${input.actorUserId}::uuid, ${input.remittanceId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    review(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_review(${input.actorUserId}::uuid, ${input.remittanceId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    commit(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_commit(
            ${input.actorUserId}::uuid,
            ${input.remittanceId}::uuid,
            ${input.idempotencyKey}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    cancel(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_cancel(
            ${input.actorUserId}::uuid,
            ${input.remittanceId}::uuid,
            ${input.idempotencyKey}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    submit(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_submit(
            ${input.actorUserId}::uuid,
            ${input.remittanceId}::uuid,
            ${input.idempotencyKey},
            ${input.confirmReview === true}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    previewLimit(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.sender_limit_preview(
            ${input.actorUserId}::uuid,
            ${input.senderCustomerId}::uuid,
            ${input.sourceAmountMinor}::bigint
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    readLimitEvaluation(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.sender_limit_read(${input.actorUserId}::uuid, ${input.remittanceId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    claim(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_claim_submission(${input.actorUserId}::uuid, ${input.remittanceId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    recordAttempt(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_record_attempt(
            ${input.actorUserId}::uuid,
            ${input.remittanceId}::uuid,
            ${input.outcome}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    async previewPayout(input) {
      const remittanceId = await resolvePayoutRemittance(prisma, input.actorUserId, input.transferKey);
      if (!remittanceId) {
        return { status: "not_found" };
      }
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_preview_payout(${input.actorUserId}::uuid, ${remittanceId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    async openReceiverDocument(input) {
      const remittanceId = await resolvePayoutRemittance(prisma, input.actorUserId, input.transferKey);
      if (!remittanceId) {
        return { status: "not_found" };
      }
      const uploadToken = randomBytes(32).toString("hex");
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: { documentId: string; expiresAt: string } | string }>>`
          SELECT app.transfer_open_receiver_document(
            ${input.actorUserId}::uuid,
            ${remittanceId}::uuid,
            ${input.documentType},
            ${input.issuingCountry},
            ${input.issueDate ?? null}::date,
            ${input.expiryDate ?? null}::date,
            ${input.fileName},
            ${input.contentType},
            ${input.byteSize}::bigint,
            ${input.documentNumber ?? null},
            ${createHash("sha256").update(uploadToken).digest("hex")},
            ${input.givenName},
            ${input.middleName},
            ${input.familyName}
          ) AS result
        `;
        const opened = jsonValue(rows[0]?.result);
        if (!opened?.documentId) {
          throw new Error("invalid");
        }
        return {
          documentId: opened.documentId,
          uploadToken,
          expiresAt: opened.expiresAt,
        };
      });
    },
    async openPayoutOtp(input) {
      const remittanceId = await resolvePayoutRemittance(prisma, input.actorUserId, input.transferKey);
      if (!remittanceId) {
        return { status: "not_found" };
      }
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: { expiresAt: string } | string }>>`
          SELECT app.transfer_open_payout_otp(
            ${input.actorUserId}::uuid,
            ${remittanceId}::uuid,
            ${input.e164},
            ${input.codeHash}
          ) AS result
        `;
        const opened = jsonValue(rows[0]?.result);
        if (!opened?.expiresAt) {
          throw new Error("invalid");
        }
        return opened;
      });
    },
    async voidPayoutOtp(input) {
      const remittanceId = await resolvePayoutRemittance(prisma, input.actorUserId, input.transferKey);
      if (!remittanceId) {
        return { status: "not_found" };
      }
      return call(async () => {
        await prisma.$executeRaw`
          SELECT app.transfer_void_payout_otp(
            ${input.actorUserId}::uuid,
            ${remittanceId}::uuid,
            ${input.codeHash}
          )
        `;
        return { voided: true as const };
      });
    },
    async performPayout(input) {
      const remittanceId = await resolvePayoutRemittance(prisma, input.actorUserId, input.transferKey);
      if (!remittanceId) {
        return { status: "not_found" };
      }
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_perform_payout(
            ${input.actorUserId}::uuid,
            ${remittanceId}::uuid,
            ${input.codeHash ?? null}::text
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    applyCallback(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown> | string }>>`
          SELECT app.transfer_apply_callback(
            ${input.idempotencyKey},
            ${input.eventId},
            ${input.outcome},
            ${input.amountMinor}::bigint
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    reconciliation(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: Record<string, unknown>[] | string }>>`
          SELECT app.transfer_reconciliation(${input.actorUserId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result) ?? [];
      });
    },
  };
}
