import { randomBytes } from "node:crypto";
import type { PrismaClient } from "./generated/prisma/client";
import type { WriteResult } from "./authorization";

const e164Pattern = /^\+[1-9][0-9]{1,14}$/;
const receiverCursorId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function likePattern(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return `%${trimmed.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

function encodeReceiverCursor(row: { family_name: string; given_name: string; id: string }): string {
  return Buffer.from(JSON.stringify({ f: row.family_name, g: row.given_name, i: row.id }), "utf8").toString("base64url");
}

function decodeReceiverCursor(
  value: string | undefined,
): { family: string; given: string; id: string } | null | "invalid" {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      f?: unknown;
      g?: unknown;
      i?: unknown;
    };
    if (
      typeof parsed.f !== "string" ||
      typeof parsed.g !== "string" ||
      typeof parsed.i !== "string" ||
      !receiverCursorId.test(parsed.i)
    ) {
      return "invalid";
    }
    return { family: parsed.f, given: parsed.g, id: parsed.i };
  } catch {
    return "invalid";
  }
}

export type VisibleTransfer = {
  id: string;
  transferReference: string;
  sourceAmountMinor: number;
  currencyCode: string;
  status: string;
  customerRole: "sender" | "receiver";
  notice?: string;
};

export type TransferReceipt = VisibleTransfer & {
  senderName: string;
  receiverName: string;
  businessName: string | null;
  feeMinor: number;
  totalMinor: number;
};

export type CustomerProfile = {
  id: string;
  customerReference: string;
  givenName: string;
  familyName: string;
  activeContact: string | null;
};

export type ServedParty = {
  customerId: string;
  givenName: string;
  familyName: string;
  mobile: string | null;
};

export type ServedCustomerLookup = {
  customer: ServedParty & { documentOnFile: boolean };
  receivers: ServedParty[];
};

export type ServedReceiver = ServedParty & {
  residenceCountry: string | null;
};

export type ServedReceiverPage = {
  items: ServedReceiver[];
  nextCursor: string | null;
};

export type TransferPage = {
  count: number;
  totalSourceAmountMinor: number;
  transfers: VisibleTransfer[];
};

type OperatorScope = {
  membershipId: string;
  mainAgentId: string;
  subAgentId: string;
  actorUserId: string;
};

type SessionInput = OperatorScope & {
  purpose: "SEND" | "PAYOUT";
  e164: string;
  givenName: string;
  familyName: string;
};

export type CustomerRepository = {
  startVerification(
    input: SessionInput,
  ): Promise<WriteResult<{ id: string; status: "draft" }>>;
  abandonVerification(input: {
    sessionId: string;
    membershipId: string;
  }): Promise<WriteResult<{ id: string; status: "abandoned" }>>;
  approveWithFakeVerifier(input: {
    sessionId: string;
    membershipId: string;
    decision: "create" | "reuse";
    customerReference?: string;
  }): Promise<
    WriteResult<{
      sessionId: string;
      customerId: string;
      customerReference: string;
      givenName: string;
      familyName: string;
    }>
  >;
  addMobile(input: OperatorScope & { customerId: string; e164: string; asActive: boolean }): Promise<
    WriteResult<{ assignmentId: string }>
  >;
  verifyMobile(input: OperatorScope & { customerId: string; assignmentId: string }): Promise<
    WriteResult<{ assignmentId: string }>
  >;
  switchActiveContact(
    input: OperatorScope & { customerId: string; assignmentId: string },
  ): Promise<WriteResult<{ assignmentId: string }>>;
  endOwnership(
    input: OperatorScope & { customerId: string; assignmentId: string },
  ): Promise<WriteResult<{ assignmentId: string }>>;
  reassignNumber(
    input: OperatorScope & { customerId: string; e164: string; asActive: boolean },
  ): Promise<WriteResult<{ assignmentId: string; customerId: string; e164: string }>>;
  getCustomerProfile(
    input: OperatorScope & { customerId: string },
  ): Promise<WriteResult<CustomerProfile>>;
  lookupServedCustomer(
    input: OperatorScope & { e164?: string; customerReference?: string },
  ): Promise<WriteResult<ServedCustomerLookup>>;
  listSenderReceivers(
    input: OperatorScope & { customerId: string; search?: string; limit: number; cursor?: string },
  ): Promise<WriteResult<ServedReceiverPage>>;
  listVisibleTransfers(
    input: OperatorScope & {
      customerId: string;
      search?: string;
      limit: number;
      cursor?: string;
      exportAll?: boolean;
    },
  ): Promise<WriteResult<TransferPage>>;
  getVisibleTransfer(input: OperatorScope & { remittanceId: string; customerId?: string }): Promise<
    WriteResult<TransferReceipt>
  >;
};

export function createCustomers(prisma: PrismaClient): CustomerRepository {
  return {
    async startVerification(input) {
      if (!e164Pattern.test(input.e164)) {
        return { status: "invalid" };
      }
      const operator = await loadOperator(prisma, input);
      if (operator.status !== "ok") {
        return operator;
      }
      const session = await prisma.customerVerificationSession.create({
        data: {
          mainAgentId: input.mainAgentId,
          subAgentId: input.subAgentId,
          membershipId: input.membershipId,
          purpose: input.purpose,
          status: "DRAFT",
          e164: input.e164,
          givenName: input.givenName,
          familyName: input.familyName,
        },
        select: { id: true },
      });
      return { status: "ok", value: { id: session.id, status: "draft" } };
    },

    async abandonVerification(input) {
      return prisma.$transaction(async (tx) => {
        const locked = await lockSession(tx, input.sessionId, input.membershipId);
        if (locked.status !== "ok") {
          return locked;
        }
        if (locked.value.status !== "DRAFT") {
          return { status: "conflict" };
        }
        await tx.customerVerificationSession.update({
          where: { id: input.sessionId },
          data: { status: "ABANDONED", abandonedAt: new Date() },
        });
        return { status: "ok" as const, value: { id: input.sessionId, status: "abandoned" as const } };
      });
    },

    async approveWithFakeVerifier(input) {
      if (input.decision === "reuse" && (!input.customerReference || input.customerReference.startsWith("+"))) {
        return { status: "invalid" };
      }
      return prisma.$transaction(async (tx) => {
        const locked = await lockSession(tx, input.sessionId, input.membershipId);
        if (locked.status !== "ok") {
          return locked;
        }
        if (locked.value.status !== "DRAFT") {
          return { status: "conflict" };
        }
        const session = locked.value;
        const customer =
          input.decision === "create"
            ? await createCustomer(tx, session.mainAgentId, session.givenName, session.familyName)
            : await tx.customer.findFirst({
                where: {
                  mainAgentId: session.mainAgentId,
                  customerReference: input.customerReference,
                },
                select: { id: true, customerReference: true, givenName: true, familyName: true },
              });
        if (!customer) {
          return { status: "not_found" as const };
        }
        await tx.customerVerificationSession.update({
          where: { id: session.id },
          data: {
            status: "APPROVED",
            customerId: customer.id,
            verifier: "FAKE",
            approvedAt: new Date(),
          },
        });
        return {
          status: "ok" as const,
          value: {
            sessionId: session.id,
            customerId: customer.id,
            customerReference: customer.customerReference,
            givenName: customer.givenName,
            familyName: customer.familyName,
          },
        };
      });
    },

    addMobile(input) {
      return changeMobile<{ assignmentId: string }>(prisma, input, async (tx, scope) => {
        const openOwner = await lockOpenAssignment(tx, scope.mainAgentId, input.e164);
        if (openOwner) {
          return { status: "conflict" };
        }
        if (input.asActive) {
          await clearActiveContact(tx, scope.mainAgentId, input.customerId);
        }
        const created = await tx.customerMobileAssignment.create({
          data: {
            mainAgentId: scope.mainAgentId,
            customerId: input.customerId,
            e164: input.e164,
            assignedAt: new Date(),
            isActiveContact: input.asActive,
            actorUserId: scope.actorUserId,
          },
          select: { id: true },
        });
        return { status: "ok", value: { assignmentId: created.id } };
      });
    },

    verifyMobile(input) {
      return changeMobile<{ assignmentId: string }>(prisma, input, async (tx, scope) => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM app.customer_mobile_assignments
          WHERE id = ${input.assignmentId}::uuid
            AND customer_id = ${input.customerId}::uuid
            AND main_agent_id = ${scope.mainAgentId}::uuid
            AND ended_at IS NULL
          FOR UPDATE
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        await tx.customerMobileAssignment.update({
          where: { id: row.id },
          data: { verifiedAt: new Date() },
        });
        return { status: "ok", value: { assignmentId: row.id } };
      });
    },

    switchActiveContact(input) {
      return changeMobile<{ assignmentId: string }>(prisma, input, async (tx, scope) => {
        await lockCustomerAssignments(tx, scope.mainAgentId, input.customerId);
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM app.customer_mobile_assignments
          WHERE id = ${input.assignmentId}::uuid
            AND customer_id = ${input.customerId}::uuid
            AND main_agent_id = ${scope.mainAgentId}::uuid
            AND ended_at IS NULL
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        await clearActiveContact(tx, scope.mainAgentId, input.customerId);
        await tx.customerMobileAssignment.update({
          where: { id: row.id },
          data: { isActiveContact: true },
        });
        return { status: "ok", value: { assignmentId: row.id } };
      });
    },

    endOwnership(input) {
      return changeMobile<{ assignmentId: string }>(prisma, input, async (tx, scope) => {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM app.customer_mobile_assignments
          WHERE id = ${input.assignmentId}::uuid
            AND customer_id = ${input.customerId}::uuid
            AND main_agent_id = ${scope.mainAgentId}::uuid
            AND ended_at IS NULL
          FOR UPDATE
        `;
        const row = rows[0];
        if (!row) {
          return { status: "not_found" };
        }
        await tx.customerMobileAssignment.update({
          where: { id: row.id },
          data: { endedAt: new Date(), isActiveContact: false },
        });
        return { status: "ok", value: { assignmentId: row.id } };
      });
    },

    reassignNumber(input) {
      return changeMobile<{ assignmentId: string; customerId: string; e164: string }>(
        prisma,
        input,
        async (tx, scope) => {
        const current = await lockOpenAssignment(tx, scope.mainAgentId, input.e164);
        if (!current) {
          return { status: "not_found" };
        }
        if (current.customerId === input.customerId) {
          return { status: "conflict" };
        }
        await lockCustomerAssignments(tx, scope.mainAgentId, input.customerId);
        const clock = await tx.$queryRaw<Array<{ at: Date }>>`SELECT clock_timestamp() AS at`;
        const at = clock[0]?.at ?? new Date();
        if (input.asActive) {
          await clearActiveContact(tx, scope.mainAgentId, input.customerId);
        }
        await tx.customerMobileAssignment.update({
          where: { id: current.id },
          data: { endedAt: at, isActiveContact: false },
        });
        const created = await tx.customerMobileAssignment.create({
          data: {
            mainAgentId: scope.mainAgentId,
            customerId: input.customerId,
            e164: input.e164,
            assignedAt: at,
            isActiveContact: input.asActive,
            actorUserId: scope.actorUserId,
          },
          select: { id: true },
        });
        return {
          status: "ok",
          value: { assignmentId: created.id, customerId: input.customerId, e164: input.e164 },
        };
      });
    },

    async lookupServedCustomer(input) {
      const mobile = input.e164?.trim() ?? "";
      const reference = input.customerReference?.trim() ?? "";
      if ((mobile.length > 0) === (reference.length > 0) || reference.length > 64) {
        return { status: "invalid" };
      }
      if (mobile && !e164Pattern.test(mobile)) {
        return { status: "invalid" };
      }
      const operator = await loadOperator(prisma, input);
      if (operator.status !== "ok") {
        return operator;
      }
      const owners = mobile
        ? await prisma.$queryRaw<
            Array<{ id: string; given_name: string; family_name: string; e164: string | null; document_on_file: boolean }>
          >`
            SELECT c.id, c.given_name, c.family_name, a.e164,
              EXISTS (
                SELECT 1 FROM app.customer_documents d
                WHERE d.customer_id = c.id
                  AND d.main_agent_id = c.main_agent_id
                  AND d.is_active
              ) AS document_on_file
            FROM app.customer_mobile_assignments a
            JOIN app.customers c
              ON c.id = a.customer_id AND c.main_agent_id = a.main_agent_id
            WHERE a.main_agent_id = ${input.mainAgentId}::uuid
              AND a.e164 = ${mobile}
              AND a.ended_at IS NULL
            LIMIT 1
          `
        : await prisma.$queryRaw<
            Array<{ id: string; given_name: string; family_name: string; e164: string | null; document_on_file: boolean }>
          >`
            SELECT c.id, c.given_name, c.family_name, mobile.e164,
              EXISTS (
                SELECT 1 FROM app.customer_documents d
                WHERE d.customer_id = c.id
                  AND d.main_agent_id = c.main_agent_id
                  AND d.is_active
              ) AS document_on_file
            FROM app.customers c
            LEFT JOIN app.customer_mobile_assignments mobile
              ON mobile.customer_id = c.id
             AND mobile.main_agent_id = c.main_agent_id
             AND mobile.is_active_contact = true
             AND mobile.ended_at IS NULL
            WHERE c.main_agent_id = ${input.mainAgentId}::uuid
              AND c.customer_reference = ${reference}
            LIMIT 1
          `;
      const owner = owners[0];
      if (!owner) {
        return { status: "not_found" };
      }
      if (mobile) {
        await rememberMobileAccess(prisma, input.membershipId, input.mainAgentId, owner.id);
      }
      const served = await canServe(prisma, input.membershipId, input.mainAgentId, owner.id);
      if (!served) {
        return { status: "not_found" };
      }
      const receivers = await prisma.$queryRaw<
        Array<{ id: string; given_name: string; family_name: string; mobile: string | null }>
      >`
        SELECT DISTINCT ON (receiver.id)
               receiver.id,
               receiver.given_name,
               receiver.family_name,
               mobile.e164 AS mobile
        FROM app.remittances r
        JOIN app.remittance_agent_participations p
          ON p.remittance_id = r.id
         AND p.main_agent_id = r.main_agent_id
         AND p.membership_id = ${input.membershipId}::uuid
         AND p.side = 'SEND'
        JOIN app.customers receiver
          ON receiver.id = r.receiver_customer_id
         AND receiver.main_agent_id = r.main_agent_id
        LEFT JOIN app.customer_mobile_assignments mobile
          ON mobile.customer_id = receiver.id
         AND mobile.main_agent_id = receiver.main_agent_id
         AND mobile.is_active_contact = true
         AND mobile.ended_at IS NULL
        WHERE r.main_agent_id = ${input.mainAgentId}::uuid
          AND r.sender_customer_id = ${owner.id}::uuid
          AND receiver.id <> ${owner.id}::uuid
        ORDER BY receiver.id
      `;
      return {
        status: "ok",
        value: {
          customer: {
            customerId: owner.id,
            givenName: owner.given_name,
            familyName: owner.family_name,
            mobile: owner.e164,
            documentOnFile: owner.document_on_file === true,
          },
          receivers: receivers
            .map((row) => ({
              customerId: row.id,
              givenName: row.given_name,
              familyName: row.family_name,
              mobile: row.mobile,
            }))
            .sort((left, right) =>
              `${left.familyName} ${left.givenName}`.localeCompare(`${right.familyName} ${right.givenName}`),
            ),
        },
      };
    },

    async listSenderReceivers(input) {
      const cursor = decodeReceiverCursor(input.cursor);
      if (cursor === "invalid" || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50) {
        return { status: "invalid" };
      }
      const operator = await loadOperator(prisma, input);
      if (operator.status !== "ok") {
        return operator;
      }
      const served = await canServe(prisma, input.membershipId, input.mainAgentId, input.customerId);
      if (!served) {
        return { status: "not_found" };
      }
      const pattern = likePattern(input.search);
      const rows = await prisma.$queryRaw<
        Array<{
          id: string;
          given_name: string;
          family_name: string;
          mobile: string | null;
          residence_country: string | null;
        }>
      >`
        SELECT receiver.id,
               receiver.given_name,
               receiver.family_name,
               mobile.e164 AS mobile,
               receiver.residence_country
        FROM (
          SELECT DISTINCT r.receiver_customer_id AS id
          FROM app.remittances r
          JOIN app.remittance_agent_participations p
            ON p.remittance_id = r.id
           AND p.main_agent_id = r.main_agent_id
           AND p.membership_id = ${input.membershipId}::uuid
           AND p.side = 'SEND'
          WHERE r.main_agent_id = ${input.mainAgentId}::uuid
            AND r.sender_customer_id = ${input.customerId}::uuid
            AND r.receiver_customer_id <> ${input.customerId}::uuid
        ) eligible
        JOIN app.customers receiver
          ON receiver.id = eligible.id
         AND receiver.main_agent_id = ${input.mainAgentId}::uuid
        LEFT JOIN app.customer_mobile_assignments mobile
          ON mobile.customer_id = receiver.id
         AND mobile.main_agent_id = receiver.main_agent_id
         AND mobile.is_active_contact = true
         AND mobile.ended_at IS NULL
        WHERE (
          ${pattern}::text IS NULL
          OR receiver.given_name ILIKE ${pattern} ESCAPE '\\'
          OR receiver.family_name ILIKE ${pattern} ESCAPE '\\'
        )
          AND (
            ${cursor?.id ?? null}::uuid IS NULL
            OR (receiver.family_name, receiver.given_name, receiver.id)
              > (${cursor?.family ?? ""}, ${cursor?.given ?? ""}, ${cursor?.id ?? null}::uuid)
          )
        ORDER BY receiver.family_name, receiver.given_name, receiver.id
        LIMIT ${input.limit + 1}
      `;
      const page = rows.slice(0, input.limit);
      const last = page.at(-1);
      return {
        status: "ok",
        value: {
          items: page.map((row) => ({
            customerId: row.id,
            givenName: row.given_name,
            familyName: row.family_name,
            mobile: row.mobile,
            residenceCountry: row.residence_country?.trim() || null,
          })),
          nextCursor: rows.length > input.limit && last ? encodeReceiverCursor(last) : null,
        },
      };
    },

    async getCustomerProfile(input) {
      const served = await canServe(prisma, input.membershipId, input.mainAgentId, input.customerId);
      if (!served) {
        return { status: "not_found" };
      }
      const customer = await prisma.customer.findFirst({
        where: { id: input.customerId, mainAgentId: input.mainAgentId },
        select: { id: true, customerReference: true, givenName: true, familyName: true },
      });
      if (!customer) {
        return { status: "not_found" };
      }
      const active = await prisma.customerMobileAssignment.findFirst({
        where: {
          customerId: customer.id,
          mainAgentId: input.mainAgentId,
          isActiveContact: true,
          endedAt: null,
        },
        select: { e164: true },
      });
      return {
        status: "ok",
        value: { ...customer, activeContact: active?.e164 ?? null },
      };
    },

    async listVisibleTransfers(input) {
      const served = await canServe(prisma, input.membershipId, input.mainAgentId, input.customerId);
      if (!served) {
        return { status: "not_found" };
      }
  const visible = await loadVisible(
    prisma,
    input.membershipId,
    input.mainAgentId,
    input.customerId,
    normalizeSearch(input.search),
  );
      let page = visible;
      if (!input.exportAll) {
        if (input.cursor) {
          const cursorIndex = visible.findIndex((transfer) => transfer.id === input.cursor);
          if (cursorIndex < 0) {
            return { status: "invalid" };
          }
          page = visible.slice(cursorIndex + 1);
        }
        page = page.slice(0, input.limit);
      }
      return {
        status: "ok",
        value: {
          count: visible.length,
          totalSourceAmountMinor: visible.reduce((sum, transfer) => sum + transfer.sourceAmountMinor, 0),
          transfers: page,
        },
      };
    },

    async getVisibleTransfer(input) {
      const rows = await prisma.$queryRaw<ReceiptRow[]>`
        SELECT r.id,
               r.transfer_reference,
               r.source_amount_minor,
               r.fee_minor,
               r.total_debit_minor,
               r.currency_code,
               r.status::text AS status,
               CASE WHEN p.side = 'SEND' THEN 'sender' ELSE 'receiver' END AS customer_role,
               COALESCE(r.sender_given_name, sender.given_name) AS sender_given_name,
               COALESCE(r.sender_family_name, sender.family_name) AS sender_family_name,
               COALESCE(r.receiver_given_name, receiver.given_name) AS receiver_given_name,
               COALESCE(r.receiver_family_name, receiver.family_name) AS receiver_family_name,
               r.sender_customer_id,
               r.receiver_customer_id,
               CASE
                 WHEN i.id IS NOT NULL THEN i.snapshot->>'legalName'
                 ELSE app.agent_receipt_business_name(r.main_agent_id, p.sub_agent_id)
               END AS business_name
        FROM app.remittances r
        JOIN app.remittance_agent_participations p
          ON p.remittance_id = r.id AND p.main_agent_id = r.main_agent_id
        LEFT JOIN app.transfer_receipt_issues i
          ON i.remittance_id = r.id
         AND i.main_agent_id = r.main_agent_id
         AND i.receipt_type = p.side::text
        JOIN app.customers sender
          ON sender.id = r.sender_customer_id AND sender.main_agent_id = r.main_agent_id
        JOIN app.customers receiver
          ON receiver.id = r.receiver_customer_id AND receiver.main_agent_id = r.main_agent_id
        WHERE r.id = ${input.remittanceId}::uuid
          AND r.main_agent_id = ${input.mainAgentId}::uuid
          AND p.membership_id = ${input.membershipId}::uuid
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) {
        return { status: "not_found" };
      }
      if (input.customerId && !roleMatchesCustomer(row, input.customerId)) {
        return { status: "not_found" };
      }
      return { status: "ok", value: toReceipt(row) };
    },
  };
}

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

type LockedSession = {
  id: string;
  status: "DRAFT" | "APPROVED" | "ABANDONED";
  mainAgentId: string;
  givenName: string;
  familyName: string;
};

async function lockSession(
  tx: Tx,
  sessionId: string,
  membershipId: string,
): Promise<WriteResult<LockedSession>> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      status: "DRAFT" | "APPROVED" | "ABANDONED";
      main_agent_id: string;
      given_name: string;
      family_name: string;
    }>
  >`
    SELECT id, status::text AS status, main_agent_id, given_name, family_name
    FROM app.customer_verification_sessions
    WHERE id = ${sessionId}::uuid AND membership_id = ${membershipId}::uuid
    FOR UPDATE
  `;
  const row = rows[0];
  if (!row) {
    return { status: "not_found" };
  }
  return {
    status: "ok",
    value: {
      id: row.id,
      status: row.status,
      mainAgentId: row.main_agent_id,
      givenName: row.given_name,
      familyName: row.family_name,
    },
  };
}

async function createCustomer(
  tx: Tx,
  mainAgentId: string,
  givenName: string,
  familyName: string,
): Promise<{ id: string; customerReference: string; givenName: string; familyName: string }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const customerReference = `CUS-${randomBytes(4).toString("hex").toUpperCase()}`;
    try {
      return await tx.customer.create({
        data: { mainAgentId, customerReference, givenName, familyName },
        select: { id: true, customerReference: true, givenName: true, familyName: true },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
    }
  }
  throw new Error("customer reference was not allocated");
}

async function loadOperator(
  prisma: PrismaClient | Tx,
  scope: OperatorScope,
): Promise<WriteResult<{ id: string }>> {
  const membership = await prisma.membership.findFirst({
    where: {
      id: scope.membershipId,
      mainAgentId: scope.mainAgentId,
      subAgentId: scope.subAgentId,
      appUserId: scope.actorUserId,
      role: "OPERATOR",
      deactivatedAt: null,
      mainAgent: { is: { deactivatedAt: null } },
      subAgent: { is: { deactivatedAt: null } },
    },
    select: { id: true },
  });
  return membership ? { status: "ok", value: membership } : { status: "forbidden" };
}

async function changeMobile<T>(
  prisma: PrismaClient,
  input: OperatorScope & { customerId: string; e164?: string },
  run: (tx: Tx, scope: OperatorScope) => Promise<WriteResult<T>>,
): Promise<WriteResult<T>> {
  if (input.e164 && !e164Pattern.test(input.e164)) {
    return { status: "invalid" };
  }
  return prisma.$transaction(async (tx): Promise<WriteResult<T>> => {
    const operator = await loadOperator(tx, input);
    if (operator.status !== "ok") {
      return { status: operator.status };
    }
    const customerRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM app.customers
      WHERE id = ${input.customerId}::uuid AND main_agent_id = ${input.mainAgentId}::uuid
      FOR UPDATE
    `;
    if (!customerRows[0]) {
      return { status: "not_found" };
    }
    const served = await canServe(tx, input.membershipId, input.mainAgentId, input.customerId);
    if (!served) {
      return { status: "not_found" };
    }
    return run(tx, input);
  });
}

async function canServe(
  prisma: PrismaClient | Tx,
  membershipId: string,
  mainAgentId: string,
  customerId: string,
): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ served: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM app.customer_verification_sessions
      WHERE membership_id = ${membershipId}::uuid
        AND main_agent_id = ${mainAgentId}::uuid
        AND customer_id = ${customerId}::uuid
        AND status = 'APPROVED'
      UNION ALL
      SELECT 1
      FROM app.remittance_agent_participations p
      JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
      WHERE p.membership_id = ${membershipId}::uuid
        AND r.main_agent_id = ${mainAgentId}::uuid
        AND (
          (p.side = 'SEND' AND r.sender_customer_id = ${customerId}::uuid)
          OR (p.side = 'PAYOUT' AND r.receiver_customer_id = ${customerId}::uuid)
        )
      UNION ALL
      SELECT 1
      FROM app.operator_customer_access a
      WHERE a.membership_id = ${membershipId}::uuid
        AND a.main_agent_id = ${mainAgentId}::uuid
        AND a.customer_id = ${customerId}::uuid
    ) AS served
  `;
  return rows[0]?.served === true;
}

async function rememberMobileAccess(
  prisma: PrismaClient,
  membershipId: string,
  mainAgentId: string,
  customerId: string,
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO app.operator_customer_access (membership_id, customer_id, main_agent_id)
    VALUES (${membershipId}::uuid, ${customerId}::uuid, ${mainAgentId}::uuid)
    ON CONFLICT (membership_id, customer_id) DO NOTHING
  `;
}

async function lockOpenAssignment(
  tx: Tx,
  mainAgentId: string,
  e164: string,
): Promise<{ id: string; customerId: string } | null> {
  const rows = await tx.$queryRaw<Array<{ id: string; customer_id: string }>>`
    SELECT id, customer_id
    FROM app.customer_mobile_assignments
    WHERE main_agent_id = ${mainAgentId}::uuid AND e164 = ${e164} AND ended_at IS NULL
    FOR UPDATE
  `;
  const row = rows[0];
  return row ? { id: row.id, customerId: row.customer_id } : null;
}

async function lockCustomerAssignments(tx: Tx, mainAgentId: string, customerId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM app.customer_mobile_assignments
    WHERE main_agent_id = ${mainAgentId}::uuid AND customer_id = ${customerId}::uuid
    FOR UPDATE
  `;
}

async function clearActiveContact(tx: Tx, mainAgentId: string, customerId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE app.customer_mobile_assignments
    SET is_active_contact = false
    WHERE main_agent_id = ${mainAgentId}::uuid
      AND customer_id = ${customerId}::uuid
      AND is_active_contact = true
  `;
}

type TransferRow = {
  id: string;
  transfer_reference: string;
  source_amount_minor: bigint;
  currency_code: string;
  status: string;
  customer_role: "sender" | "receiver";
};

async function loadVisible(
  prisma: PrismaClient,
  membershipId: string,
  mainAgentId: string,
  customerId: string,
  search: string | undefined,
): Promise<VisibleTransfer[]> {
  const rows = search
    ? await prisma.$queryRaw<TransferRow[]>`
        SELECT r.id,
               r.transfer_reference,
               r.source_amount_minor,
               btrim(r.currency_code) AS currency_code,
               r.status::text AS status,
               CASE WHEN p.side = 'SEND' THEN 'sender' ELSE 'receiver' END AS customer_role
        FROM app.remittances r
        JOIN app.remittance_agent_participations p
          ON p.remittance_id = r.id AND p.main_agent_id = r.main_agent_id
        WHERE p.membership_id = ${membershipId}::uuid
          AND r.main_agent_id = ${mainAgentId}::uuid
          AND (
            (p.side = 'SEND' AND r.sender_customer_id = ${customerId}::uuid)
            OR (p.side = 'PAYOUT' AND r.receiver_customer_id = ${customerId}::uuid)
          )
          AND r.transfer_reference ILIKE ${`%${escapeLike(search)}%`} ESCAPE '\\'
        ORDER BY r.created_at DESC, r.id DESC
      `
    : await prisma.$queryRaw<TransferRow[]>`
        SELECT r.id,
               r.transfer_reference,
               r.source_amount_minor,
               btrim(r.currency_code) AS currency_code,
               r.status::text AS status,
               CASE WHEN p.side = 'SEND' THEN 'sender' ELSE 'receiver' END AS customer_role
        FROM app.remittances r
        JOIN app.remittance_agent_participations p
          ON p.remittance_id = r.id AND p.main_agent_id = r.main_agent_id
        WHERE p.membership_id = ${membershipId}::uuid
          AND r.main_agent_id = ${mainAgentId}::uuid
          AND (
            (p.side = 'SEND' AND r.sender_customer_id = ${customerId}::uuid)
            OR (p.side = 'PAYOUT' AND r.receiver_customer_id = ${customerId}::uuid)
          )
        ORDER BY r.created_at DESC, r.id DESC
      `;
  return rows.map((row) => ({
    id: row.id,
    transferReference: row.transfer_reference,
    sourceAmountMinor: Number(row.source_amount_minor),
    currencyCode: row.currency_code.trim(),
    status: row.status,
    customerRole: row.customer_role,
  }));
}

type ReceiptRow = {
  id: string;
  transfer_reference: string;
  source_amount_minor: bigint;
  fee_minor: bigint;
  total_debit_minor: bigint;
  currency_code: string;
  status: string;
  customer_role: "sender" | "receiver";
  sender_given_name: string;
  sender_family_name: string;
  receiver_given_name: string;
  receiver_family_name: string;
  sender_customer_id: string;
  receiver_customer_id: string;
  business_name: string | null;
};

function roleMatchesCustomer(row: ReceiptRow, customerId: string): boolean {
  return (
    (row.customer_role === "sender" && row.sender_customer_id === customerId) ||
    (row.customer_role === "receiver" && row.receiver_customer_id === customerId)
  );
}

function presentTransfer(row: { id: string; transfer_reference: string; source_amount_minor: bigint; currency_code: string; status: string; customer_role: "sender" | "receiver" }): VisibleTransfer {
  return {
    id: row.id,
    transferReference: row.transfer_reference,
    sourceAmountMinor: Number(row.source_amount_minor),
    currencyCode: row.currency_code.trim(),
    status: row.status,
    customerRole: row.customer_role,
    ...(row.status === "PENDING_COMPLIANCE" ? { notice: "Pending compliance review" } : {}),
  };
}

function toReceipt(row: ReceiptRow): TransferReceipt {
  return {
    ...presentTransfer(row),
    senderName: `${row.sender_given_name} ${row.sender_family_name}`,
    receiverName: `${row.receiver_given_name} ${row.receiver_family_name}`,
    businessName: row.business_name,
    feeMinor: Number(row.fee_minor),
    totalMinor: Number(row.total_debit_minor),
    transferReference: row.transfer_reference,
    sourceAmountMinor: Number(row.source_amount_minor),
    currencyCode: row.currency_code.trim(),
    status: row.status,
    customerRole: row.customer_role,
  };
}

function normalizeSearch(search: string | undefined): string | undefined {
  const trimmed = search?.trim();
  return trimmed ? trimmed : undefined;
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
