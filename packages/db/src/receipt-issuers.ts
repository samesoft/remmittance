import { errorText } from "./finance";
import { PrismaClient } from "./generated/prisma/client";

export type ReceiptIssuerResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "conflict"; reason: string }
  | { status: "invalid"; reason: string };

export type ReceiptOutlet = {
  id: string;
  name: string;
  mainAgentId: string;
  mainAgentName: string;
  legalRelationship: string | null;
};

export type ReceiptIssuerVersion = {
  id: string;
  outletSubAgentId: string | null;
  receiptType: "SEND" | "PAYOUT";
  issuerSubAgentId: string | null;
  versionNumber: number;
  status: string;
  showLegalName: boolean;
  showTradingName: boolean;
  showIssuerAddress: boolean;
  showOutletName: boolean;
  showOutletAddress: boolean;
  registrationCodes: string[];
  notice: string | null;
  createdBy: string;
  publishedBy: string | null;
};

export type IssuedReceipt = {
  templateVersionId: string;
  receiptType: "SEND" | "PAYOUT";
  lines: string[];
  legalName?: string;
  tradingName?: string;
  issuerAddress?: string;
  outletName?: string;
  outletAddress?: string;
  registrations?: Array<{ code: string; identifier: string }>;
  notice?: string;
};

export type ReceiptIssuerRepository = {
  outlets(actorUserId: string): Promise<ReceiptIssuerResult<ReceiptOutlet[]>>;
  list(actorUserId: string, outletSubAgentId: string | null): Promise<ReceiptIssuerResult<ReceiptIssuerVersion[]>>;
  draft(input: {
    actorUserId: string;
    outletSubAgentId: string | null;
    receiptType: "SEND" | "PAYOUT";
    issuerSubAgentId: string | null;
    showLegalName: boolean;
    showTradingName: boolean;
    showIssuerAddress: boolean;
    showOutletName: boolean;
    showOutletAddress: boolean;
    registrationCodes: string[];
    notice: string | null;
  }): Promise<ReceiptIssuerResult<ReceiptIssuerVersion[]>>;
  publish(actorUserId: string, versionId: string): Promise<ReceiptIssuerResult<ReceiptIssuerVersion[]>>;
  preview(
    actorUserId: string,
    versionId: string,
  ): Promise<ReceiptIssuerResult<{ outcome: string; display?: IssuedReceipt }>>;
  readIssued(input: {
    actorUserId: string;
    remittanceId: string;
    receiptType: "SEND" | "PAYOUT";
  }): Promise<ReceiptIssuerResult<IssuedReceipt>>;
};

function mapped<T>(error: unknown): ReceiptIssuerResult<T> | undefined {
  const text = errorText(error);
  if (text.includes("issuer_setup_required")) {
    return { status: "conflict", reason: "issuer_setup_required" };
  }
  if (text.includes("issuer_not_approved")) {
    return { status: "conflict", reason: "issuer_not_approved" };
  }
  if (text.includes("author_cannot_publish")) {
    return { status: "conflict", reason: "author_cannot_publish" };
  }
  if (text.includes("invalid_issuer") || text.includes("invalid_request")) {
    return { status: "invalid", reason: "invalid_request" };
  }
  if (/42501|\bforbidden\b/.test(text)) {
    return { status: "forbidden" };
  }
  if (/02000|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
  if (/23514|\bconflict\b/.test(text)) {
    return { status: "conflict", reason: "conflict" };
  }
  return undefined;
}

function jsonValue<T>(value: T | string | undefined): T | undefined {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value;
}

async function call<T>(run: () => Promise<T | undefined>): Promise<ReceiptIssuerResult<T>> {
  try {
    const value = await run();
    if (value === undefined) {
      return { status: "invalid", reason: "invalid_request" };
    }
    return { status: "ok", value };
  } catch (error) {
    const result = mapped<T>(error);
    if (result) {
      return result;
    }
    throw error;
  }
}

export function createReceiptIssuers(prisma: PrismaClient): ReceiptIssuerRepository {
  return {
    outlets(actorUserId) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: ReceiptOutlet[] | string }>>`
          SELECT app.receipt_issuer_outlets(${actorUserId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    list(actorUserId, outletSubAgentId) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: ReceiptIssuerVersion[] | string }>>`
          SELECT app.receipt_issuer_list(${actorUserId}::uuid, ${outletSubAgentId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    draft(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: ReceiptIssuerVersion[] | string }>>`
          SELECT app.receipt_issuer_draft(
            ${input.actorUserId}::uuid,
            ${input.outletSubAgentId}::uuid,
            ${input.receiptType},
            ${input.issuerSubAgentId}::uuid,
            ${input.showLegalName}::boolean,
            ${input.showTradingName}::boolean,
            ${input.showIssuerAddress}::boolean,
            ${input.showOutletName}::boolean,
            ${input.showOutletAddress}::boolean,
            ${JSON.stringify(input.registrationCodes)}::jsonb,
            ${input.notice}::text
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    publish(actorUserId, versionId) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: ReceiptIssuerVersion[] | string }>>`
          SELECT app.receipt_issuer_publish(${actorUserId}::uuid, ${versionId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    preview(actorUserId, versionId) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: { outcome: string; display?: IssuedReceipt } | string }>>`
          SELECT app.receipt_issuer_preview(${actorUserId}::uuid, ${versionId}::uuid) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
    readIssued(input) {
      return call(async () => {
        const rows = await prisma.$queryRaw<Array<{ result: IssuedReceipt | string }>>`
          SELECT app.receipt_issued(
            ${input.actorUserId}::uuid,
            ${input.remittanceId}::uuid,
            ${input.receiptType}
          ) AS result
        `;
        return jsonValue(rows[0]?.result);
      });
    },
  };
}
