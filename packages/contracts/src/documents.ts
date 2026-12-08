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
