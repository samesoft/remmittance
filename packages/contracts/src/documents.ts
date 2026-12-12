import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const documentUploadSchema = z.object({
  documentType: z.enum(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"]),
  issuingCountry: z.string().trim().regex(/^[A-Za-z]{2}$/),
  issueDate: isoDate.optional(),
  expiryDate: isoDate.optional(),
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png"]),
  byteSize: z.number().int().positive().max(10_485_760),
  documentNumber: z.string().trim().regex(/^[A-Za-z0-9]{4,32}$/).optional(),
}).superRefine((value, context) => {
  if (value.documentType === "PASSPORT" && value.expiryDate === undefined) {
    context.addIssue({ code: "custom", path: ["expiryDate"], message: "passport_expiry_required" });
  }
});

export const documentReviewSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
});

const printedName = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;

export const payoutReceiverDocumentSchema = documentUploadSchema.extend({
  givenName: z.string().trim().min(1).max(80),
  middleName: z.string().trim().max(80).optional(),
  familyName: z.string().trim().min(1).max(80),
});

export type ReceiverDocumentIdentity = {
  givenName: string;
  middleName: string | null;
  familyName: string;
  recordedLegalName: string;
};

/** The name read from the receiver's document. A one-word legal name is refused here so it is not copied onto the customer. */
export function receiverDocumentIdentity(input: {
  givenName?: string | null;
  middleName?: string | null;
  familyName?: string | null;
}): { ok: true; value: ReceiverDocumentIdentity } | { ok: false; field: "givenName" | "middleName" | "familyName" } {
  const givenName = cleanPrintedName(input.givenName);
  const familyName = cleanPrintedName(input.familyName);
  const middleRaw = input.middleName?.normalize("NFC").trim() ?? "";
  const middleName = middleRaw ? cleanPrintedName(middleRaw) : null;
  if (!givenName) {
    return { ok: false, field: "givenName" };
  }
  if (middleRaw && !middleName) {
    return { ok: false, field: "middleName" };
  }
  if (!familyName) {
    return { ok: false, field: "familyName" };
  }
  const recordedLegalName = [givenName, middleName, familyName].filter((part) => part).join(" ");
  if (recordedLegalName.length > 160 || !recordedLegalName.includes(" ")) {
    return { ok: false, field: "familyName" };
  }
  return { ok: true, value: { givenName, middleName, familyName, recordedLegalName } };
}

function cleanPrintedName(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > 80 || !printedName.test(trimmed)) {
    return null;
  }
  return trimmed;
}
