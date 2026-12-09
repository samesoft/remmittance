import { createHash, randomBytes } from "node:crypto";
import type { GivenNameReview } from "@remit/contracts";
import { PrismaClient } from "./generated/prisma/client";
import type { FormResult } from "./customer-forms";

const fieldKeys = ["given_names", "surname", "date_of_birth", "document_number", "issuing_country", "issuing_state", "expiry"] as const;
const supportedByDocument: Record<string, ReadonlyArray<(typeof fieldKeys)[number]>> = {
  PASSPORT: fieldKeys,
  NATIONAL_ID: fieldKeys,
  RESIDENCE_PERMIT: fieldKeys,
  OTHER: ["document_number", "issuing_country", "issuing_state", "expiry"],
};

export type CaptureField = {
  fieldKey: (typeof fieldKeys)[number];
  value: string | null;
  confidence: "high" | "low" | "missing" | "ambiguous";
  source?: "ocr" | "manual" | "printed_text" | "passport_mrz" | "licence_barcode";
};

export type CaptureConflict = {
  fieldKey: (typeof fieldKeys)[number];
  values: Array<{ value: string; source: string }>;
};

export type CaptureExtraction = {
  status: "extracted" | "failed" | "blurry" | "unsupported_layout";
  fields: CaptureField[];
  conflicts?: CaptureConflict[];
  givenNameReview?: GivenNameReview;
};

export type CaptureSlot = {
  captureId: string;
  documentType: string;
  side: "FRONT" | "BACK";
  quality: string;
  feedback: string | null;
};

export type CaptureSuggestion = {
  fieldKey: string;
  value: string | null;
  confidence: string;
  source: string;
  corrected: boolean;
  nameReview?: boolean;
};

export type CaptureReview = {
  rules: Array<{ documentType: string; requirement: "REQUIRED" | "OPTIONAL"; sides: "FRONT" | "FRONT_AND_BACK" }>;
  slots: CaptureSlot[];
  suggestions: CaptureSuggestion[];
  needsOperatorReview: boolean;
};

export type DocumentCaptureRepository = {
  review(intakeId: string): Promise<CaptureReview>;
  reviewForOperator(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<CaptureReview>>;
  begin(input: {
    actorUserId: string;
    membershipId: string;
    intakeId: string;
    documentType: string;
    side: "FRONT" | "BACK";
    contentType: string;
    byteSize: number;
  }): Promise<FormResult<{ captureId: string; objectKey: string }>>;
  beginForIntake(input: {
    intakeId: string;
    documentType: string;
    side: "FRONT" | "BACK";
    contentType: string;
    byteSize: number;
  }): Promise<FormResult<{ captureId: string; objectKey: string }>>;
  slot(intakeId: string, captureId: string): Promise<{ objectKey: string; contentType: string; byteSize: number; documentType: string } | null>;
  finish(input: {
    intakeId: string;
    captureId: string;
    byteSize: number;
    detectedType: string | null;
    sha256: string;
    scan: "clean" | "rejected" | "unavailable";
    extraction: CaptureExtraction | null;
  }): Promise<FormResult<CaptureReview>>;
  prepareSubmit(input: {
    intakeId: string;
    confirmNames?: boolean;
    givenNameConfirmed?: boolean;
    firstName?: string | null;
    lastName?: string | null;
    dateOfBirth?: string | null;
    documentType?: string | null;
    issuingCountry?: string | null;
    expiryDate?: string | null;
    documentNumber?: string | null;
  }): Promise<FormResult<{ needsOperatorReview: boolean }>>;
};

export function createDocumentCapture(prisma: PrismaClient): DocumentCaptureRepository {
  return {
    async review(intakeId) {
      return readReview(prisma, intakeId);
    },

    async reviewForOperator(input) {
      const owned = await prisma.customerIntakeSession.findFirst({
        where: { id: input.intakeId, membershipId: input.membershipId, createdById: input.actorUserId },
        select: { id: true },
      });
      if (!owned) {
        return { status: "not_found" };
      }
      return { status: "ok", value: await readReview(prisma, input.intakeId) };
    },

    async begin(input) {
      const owned = await prisma.customerIntakeSession.findFirst({
        where: {
          id: input.intakeId,
          membershipId: input.membershipId,
          createdById: input.actorUserId,
          status: "DRAFT",
          membership: { appUserId: input.actorUserId, role: "OPERATOR", deactivatedAt: null },
        },
        select: { id: true },
      });
      if (!owned) {
        return { status: "not_found" };
      }
      return openSlot(prisma, input);
    },

    async beginForIntake(input) {
      const session = await prisma.customerIntakeSession.findFirst({
        where: { id: input.intakeId, status: "DRAFT" },
        select: { id: true },
      });
      if (!session) {
        return { status: "not_found" };
      }
      return openSlot(prisma, input);
    },

    async slot(intakeId, captureId) {
      const capture = await prisma.intakeDocumentCapture.findFirst({
        where: { id: captureId, intakeSessionId: intakeId },
        select: { objectKey: true, contentType: true, byteSize: true, documentType: true },
      });
      if (!capture) {
        return null;
      }
      return {
        objectKey: capture.objectKey.trim(),
        contentType: capture.contentType,
        byteSize: Number(capture.byteSize),
        documentType: capture.documentType,
      };
    },

    async finish(input) {
      const capture = await prisma.intakeDocumentCapture.findFirst({
        where: { id: input.captureId, intakeSessionId: input.intakeId },
      });
      if (!capture || Number(capture.byteSize) !== input.byteSize) {
        return { status: "not_found" };
      }
      const typeMatches = input.detectedType === capture.contentType;
      let quality = "FAILED";
      if (!typeMatches || input.scan === "rejected") {
        quality = "FAILED";
      } else if (input.scan === "unavailable" && input.extraction?.status !== "extracted") {
        quality = "PENDING";
      } else if (input.extraction?.status === "blurry") {
        quality = "BLURRY";
      } else if (input.extraction?.status === "unsupported_layout") {
        quality = "UNSUPPORTED";
      } else if (input.extraction?.status === "extracted") {
        quality = "ACCEPTED";
      }
      await prisma.intakeDocumentCapture.update({
        where: { id: capture.id },
        data: {
          sha256: input.sha256,
          scanStatus: input.scan === "clean" ? "CLEAN" : input.scan === "rejected" ? "REJECTED" : "PENDING",
          quality,
        },
      });
      if (input.scan === "rejected") {
        await prisma.$executeRaw`
          UPDATE app.intake_document_captures
          SET retain_until = clock_timestamp() + interval '14 days'
          WHERE id = ${capture.id}::uuid AND retain_until IS NULL
        `;
      }
      if (quality === "ACCEPTED" && input.extraction) {
        const blocked = new Set((input.extraction.conflicts ?? []).map((conflict) => conflict.fieldKey));
        await storeSuggestions(
          prisma,
          input.intakeId,
          capture.documentType,
          input.extraction.fields.filter((field) => !blocked.has(field.fieldKey)),
        );
        if ((input.extraction.conflicts ?? []).length > 0 || input.extraction.givenNameReview?.needsReview) {
          await prisma.customerIntakeSession.update({
            where: { id: input.intakeId },
            data: { needsOperatorReview: true },
          });
        }
      } else if (quality !== "PENDING") {
        await prisma.intakeExtractionField.deleteMany({
          where: { intakeSessionId: input.intakeId, confirmedValue: null },
        });
      }
      return { status: "ok", value: await readReview(prisma, input.intakeId) };
    },

    async prepareSubmit(input) {
      const session = await prisma.customerIntakeSession.findUnique({
        where: { id: input.intakeId },
        include: { captures: true, extractionFields: true, formVersion: { include: { documents: true } } },
      });
      if (!session || session.status !== "DRAFT") {
        return { status: "not_found" };
      }
      const blocker = blockerFor(session.formVersion.documents, session.captures);
      if (blocker) {
        return { status: "invalid", reason: blocker };
      }
      if (session.captures.length > 0 && input.confirmNames !== true) {
        return { status: "invalid", reason: "name_confirmation_required" };
      }
      const given = session.extractionFields.find((field) => field.fieldKey === "given_names");
      if (given?.confidence === "ambiguous" && !given.confirmedValue) {
        const submitted = input.firstName?.trim() ?? "";
        const suggested = given.suggestedValue?.trim() ?? "";
        const corrected = submitted.length > 0 && submitted !== suggested;
        if (!submitted || (!corrected && input.givenNameConfirmed !== true)) {
          return { status: "invalid", reason: "given_name_review_required" };
        }
      }
      if (session.captures.length > 0) {
        await confirmFields(prisma, input);
        await recordedDocumentType(prisma, input);
      }
      const needsOperatorReview = session.captures.some((capture) => capture.quality === "FAILED" || capture.quality === "UNSUPPORTED")
        || session.extractionFields.some((field) => field.confidence !== "high");
      if (needsOperatorReview) {
        await prisma.customerIntakeSession.update({
          where: { id: session.id },
          data: { needsOperatorReview: true },
        });
      }
      return { status: "ok", value: { needsOperatorReview } };
    },
  };
}

async function openSlot(
  prisma: PrismaClient,
  input: { intakeId: string; documentType: string; side: "FRONT" | "BACK"; contentType: string; byteSize: number },
): Promise<FormResult<{ captureId: string; objectKey: string }>> {
  const session = await prisma.customerIntakeSession.findUnique({
    where: { id: input.intakeId },
    include: { formVersion: { include: { documents: true } } },
  });
  const rule = session?.formVersion.documents.find((document) => document.documentType === input.documentType);
  if (!session || session.status !== "DRAFT" || !rule || rule.requirement === "HIDDEN") {
    return { status: "not_found" };
  }
  if (input.side === "BACK" && rule.sides !== "FRONT_AND_BACK") {
    return { status: "invalid", reason: "back_not_required" };
  }
  if (input.byteSize < 1 || input.byteSize > 10_485_760) {
    return { status: "invalid", reason: "invalid" };
  }
  if (!["application/pdf", "image/jpeg", "image/png"].includes(input.contentType)) {
    return { status: "invalid", reason: "invalid" };
  }
  const objectKey = randomBytes(16).toString("hex");
  const capture = await prisma.intakeDocumentCapture.upsert({
    where: {
      intakeSessionId_documentType_side: {
        intakeSessionId: input.intakeId,
        documentType: input.documentType,
        side: input.side,
      },
    },
    create: {
      intakeSessionId: input.intakeId,
      documentType: input.documentType,
      side: input.side,
      objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      scanStatus: "PENDING",
      quality: "PENDING",
    },
    update: {
      objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      sha256: null,
      scanStatus: "PENDING",
      quality: "PENDING",
    },
  });
  return { status: "ok", value: { captureId: capture.id, objectKey } };
}

async function storeSuggestions(
  prisma: PrismaClient,
  intakeId: string,
  documentType: string,
  fields: CaptureField[],
): Promise<void> {
  const allowed = new Set(supportedByDocument[documentType] ?? []);
  await prisma.intakeExtractionField.deleteMany({
    where: { intakeSessionId: intakeId, confirmedValue: null },
  });
  for (const field of fields) {
    if (!allowed.has(field.fieldKey)) {
      continue;
    }
    const suggestedValue = cleanSuggestion(field);
    const confidence = field.fieldKey === "date_of_birth" && field.confidence !== "high" ? ambiguousOr(field.confidence) : field.confidence;
    const existing = await prisma.intakeExtractionField.findUnique({
      where: { intakeSessionId_fieldKey: { intakeSessionId: intakeId, fieldKey: field.fieldKey } },
    });
    if (field.fieldKey === "given_names" && existing && (existing.confirmedValue || existing.corrected)) {
      continue;
    }
    if (existing?.confirmedValue) {
      await prisma.intakeExtractionField.update({
        where: { id: existing.id },
        data: { suggestedValue, confidence },
      });
      continue;
    }
    await createSuggestion(prisma, {
      intakeSessionId: intakeId,
      fieldKey: field.fieldKey,
      suggestedValue,
      confidence,
      source: storedSource(field.source),
      corrected: false,
    });
  }
}

async function createSuggestion(
  prisma: PrismaClient,
  data: {
    intakeSessionId: string;
    fieldKey: string;
    suggestedValue: string | null;
    confidence: string;
    source: string;
    corrected: boolean;
  },
): Promise<void> {
  try {
    await prisma.intakeExtractionField.create({ data });
  } catch (error) {
    const text = error instanceof Error ? error.message : "";
    if (data.source === "ocr" || !text.includes("intake_extraction_fields_source")) {
      throw error;
    }
    await prisma.intakeExtractionField.create({ data: { ...data, source: "ocr" } });
  }
}

function storedSource(source: CaptureField["source"]): string {
  if (source === "printed_text" || source === "passport_mrz" || source === "licence_barcode" || source === "manual" || source === "ocr") {
    return source;
  }
  return "ocr";
}

function cleanSuggestion(field: CaptureField): string | null {
  if (!field.value || field.confidence === "low") {
    return null;
  }
  if (field.confidence === "ambiguous" && field.fieldKey !== "given_names") {
    return null;
  }
  if (field.fieldKey === "date_of_birth" || field.fieldKey === "expiry") {
    return /^\d{4}-\d{2}-\d{2}$/.test(field.value) ? field.value : null;
  }
  if (field.fieldKey === "issuing_country") {
    return /^[A-Za-z]{2}$/.test(field.value) ? field.value.toUpperCase() : null;
  }
  if (field.fieldKey === "issuing_state") {
    const state = field.value.trim().replace(/\s+/g, " ");
    return /^[A-Za-z][A-Za-z .'-]{1,39}$/.test(state) ? state : null;
  }
  if (field.fieldKey === "document_number") {
    return /^[A-Za-z0-9]{4,32}$/.test(field.value) ? field.value : null;
  }
  return field.value;
}

function ambiguousOr(confidence: CaptureField["confidence"]): CaptureField["confidence"] {
  return confidence === "ambiguous" ? "ambiguous" : confidence;
}

const recordedTypes = new Set(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"]);

async function confirmFields(
  prisma: PrismaClient,
  input: {
    intakeId: string;
    firstName?: string | null;
    lastName?: string | null;
    dateOfBirth?: string | null;
    issuingCountry?: string | null;
    expiryDate?: string | null;
    documentNumber?: string | null;
  },
): Promise<void> {
  await confirmOne(prisma, input.intakeId, "given_names", input.firstName);
  await confirmOne(prisma, input.intakeId, "surname", input.lastName);
  if (input.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(input.dateOfBirth)) {
    await confirmOne(prisma, input.intakeId, "date_of_birth", input.dateOfBirth);
  }
  if (input.issuingCountry && /^[A-Za-z]{2}$/.test(input.issuingCountry)) {
    await confirmOne(prisma, input.intakeId, "issuing_country", input.issuingCountry.toUpperCase());
  }
  if (input.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) {
    await confirmOne(prisma, input.intakeId, "expiry", input.expiryDate);
  }
  if (input.documentNumber && /^[A-Za-z0-9]{4,32}$/.test(input.documentNumber)) {
    await confirmOne(prisma, input.intakeId, "document_number", input.documentNumber);
  }
}

async function recordedDocumentType(
  prisma: PrismaClient,
  input: { intakeId: string; documentType?: string | null },
): Promise<void> {
  if (!input.documentType || !recordedTypes.has(input.documentType)) {
    return;
  }
  const fronts = await prisma.intakeDocumentCapture.findMany({
    where: { intakeSessionId: input.intakeId, side: "FRONT" },
  });
  const front = fronts.length === 1 ? fronts[0] : undefined;
  if (!front || front.documentType === input.documentType) {
    return;
  }
  await prisma.intakeDocumentCapture.update({
    where: { id: front.id },
    data: { documentType: input.documentType },
  });
}

async function confirmOne(prisma: PrismaClient, intakeId: string, fieldKey: string, value: string | null | undefined): Promise<void> {
  if (!value) {
    return;
  }
  const existing = await prisma.intakeExtractionField.findUnique({
    where: { intakeSessionId_fieldKey: { intakeSessionId: intakeId, fieldKey } },
  });
  const corrected = existing?.suggestedValue !== value;
  if (!existing) {
    await prisma.intakeExtractionField.create({
      data: {
        intakeSessionId: intakeId,
        fieldKey,
        suggestedValue: null,
        confidence: "missing",
        source: "manual",
        corrected: true,
        confirmedValue: value,
      },
    });
    return;
  }
  await prisma.intakeExtractionField.update({
    where: { id: existing.id },
    data: { confirmedValue: value, corrected, source: corrected ? "manual" : existing.source },
  });
}

function blockerFor(
  documents: Array<{ documentType: string; requirement: string; sides: string }>,
  captures: Array<{ documentType: string; side: string; quality: string }>,
): string | null {
  for (const capture of captures) {
    if (capture.quality === "BLURRY") {
      return "image_blurry";
    }
    if (capture.quality === "PENDING") {
      return "retry";
    }
  }
  for (const document of documents) {
    if (document.requirement !== "REQUIRED") {
      continue;
    }
    const front = captures.find((capture) => capture.documentType === document.documentType && capture.side === "FRONT");
    if (!front || front.quality === "BLURRY" || front.quality === "PENDING") {
      return front?.quality === "BLURRY" ? "image_blurry" : "document_required";
    }
    if (document.sides === "FRONT_AND_BACK") {
      const back = captures.find((capture) => capture.documentType === document.documentType && capture.side === "BACK");
      if (!back) {
        return "back_missing";
      }
      if (back.quality === "BLURRY") {
        return "image_blurry";
      }
      if (back.quality === "PENDING") {
        return "retry";
      }
    }
  }
  return null;
}

async function readReview(prisma: PrismaClient, intakeId: string): Promise<CaptureReview> {
  const session = await prisma.customerIntakeSession.findUnique({
    where: { id: intakeId },
    include: { captures: { orderBy: { createdAt: "asc" } }, extractionFields: true, formVersion: { include: { documents: true } } },
  });
  const slots = (session?.captures ?? []).map((capture) => ({
    captureId: capture.id,
    documentType: capture.documentType,
    side: capture.side === "BACK" ? "BACK" as const : "FRONT" as const,
    quality: capture.quality,
    feedback: feedbackFor(capture.quality, session?.formVersion.documents ?? [], session?.captures ?? []),
  }));
  return {
    rules: (session?.formVersion.documents ?? [])
      .filter((document) => document.requirement === "REQUIRED" || document.requirement === "OPTIONAL")
      .map((document) => ({
        documentType: document.documentType,
        requirement: document.requirement === "REQUIRED" ? "REQUIRED" as const : "OPTIONAL" as const,
        sides: document.sides === "FRONT_AND_BACK" ? "FRONT_AND_BACK" as const : "FRONT" as const,
      })),
    slots,
    suggestions: (session?.extractionFields ?? []).map((field) => {
      const confirmedGiven = field.fieldKey === "given_names" ? field.confirmedValue : null;
      const nameReview = field.fieldKey === "given_names" && field.confidence === "ambiguous" && !field.confirmedValue;
      const hidden = field.confidence === "low" || (field.confidence === "ambiguous" && field.fieldKey !== "given_names");
      return {
        fieldKey: field.fieldKey,
        value: confirmedGiven ?? (hidden ? null : field.suggestedValue),
        confidence: field.confidence,
        source: field.source,
        corrected: field.corrected,
        nameReview,
      };
    }),
    needsOperatorReview: session?.needsOperatorReview ?? false,
  };
}

function feedbackFor(
  quality: string,
  documents: Array<{ documentType: string; sides: string }>,
  captures: Array<{ documentType: string; side: string }>,
): string | null {
  if (quality === "BLURRY") {
    return "image blurry";
  }
  if (quality === "PENDING") {
    return "Retry the upload.";
  }
  const missingBack = documents.some((document) => document.sides === "FRONT_AND_BACK"
    && !captures.some((capture) => capture.documentType === document.documentType && capture.side === "BACK"));
  return missingBack ? "back of document missing" : null;
}

export function captureSha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
