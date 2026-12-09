import { createHash } from "node:crypto";
import type { CaptureReview, DocumentCaptureRepository, FormResult, IntakeLinkRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import type { DocumentExtractionProvider } from "./extraction";
import { detectDocumentType } from "./file-type";
import type { DocumentScanner } from "./scanner";
import { quarantineBucket, type ObjectStorage } from "./storage";

type CaptureRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  links: IntakeLinkRepository;
  captures: DocumentCaptureRepository;
  extraction: DocumentExtractionProvider;
  storage: ObjectStorage;
  scanner: DocumentScanner;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fileContentTypes = ["application/pdf", "image/jpeg", "image/png", "application/octet-stream"];

export function registerDocumentCaptureRoutes(app: FastifyInstance, options: CaptureRouteOptions): void {
  for (const contentType of fileContentTypes) {
    if (!app.hasContentTypeParser(contentType)) {
      app.addContentTypeParser(contentType, { parseAs: "buffer", bodyLimit: 10_485_760 }, (_request, body, done) => {
        done(null, body);
      });
    }
  }

  app.get("/intake-links/review", async (request, reply) => {
    const open = await options.links.browserIntake(headerValue(request.headers["x-intake-token"]) ?? "");
    if (!open) {
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    reply.code(200).send(await options.captures.review(open.intakeId));
  });

  app.post("/intake-links/captures", async (request, reply) => {
    const open = await options.links.browserIntake(headerValue(request.headers["x-intake-token"]) ?? "");
    if (!open?.writable) {
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    const body = slotBody(request.body);
    if (!body) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.captures.beginForIntake({ intakeId: open.intakeId, ...body }));
  });

  app.put("/intake-links/captures/:captureId", async (request, reply) => {
    const open = await options.links.browserIntake(headerValue(request.headers["x-intake-token"]) ?? "");
    const captureId = routeId(request.params, "captureId");
    if (!open?.writable || !captureId || !Buffer.isBuffer(request.body)) {
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    await storeBytes(reply, open.intakeId, captureId, request.body, headerValue(request.headers["x-document-fixture"]) ?? "");
  });

  app.get("/customer-intakes/:intakeId/review", async (request, reply) => {
    const owned = await ownedIntake(request, reply);
    if (!owned) {
      return;
    }
    send(reply, await options.captures.reviewForOperator(owned));
  });

  app.post("/customer-intakes/:intakeId/captures", async (request, reply) => {
    const owned = await ownedIntake(request, reply);
    const body = slotBody(request.body);
    if (!owned || !body) {
      if (owned) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.captures.begin({ ...owned, ...body }));
  });

  app.put("/customer-intakes/:intakeId/captures/:captureId", async (request, reply) => {
    const owned = await ownedIntake(request, reply);
    const captureId = routeId(request.params, "captureId");
    if (!owned || !captureId || !Buffer.isBuffer(request.body)) {
      if (owned) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    await storeBytes(reply, owned.intakeId, captureId, request.body, headerValue(request.headers["x-document-fixture"]) ?? "");
  });

  async function storeBytes(
    reply: { code: (status: number) => { send: (body: unknown) => unknown }; header: (name: string, value: string) => unknown },
    intakeId: string,
    captureId: string,
    bytes: Buffer,
    fixtureKey: string,
  ): Promise<void> {
    reply.header("Cache-Control", "no-store");
    const declared = await options.captures.slot(intakeId, captureId);
    const detected = detectDocumentType(bytes);
    if (!declared || !detected || declared.byteSize !== bytes.length || detected !== declared.contentType) {
      reply.code(400).send({ error: "invalid", feedback: "Retry the upload." });
      return;
    }
    const scan = await options.scanner.scan(bytes);
    const extraction = scan === "rejected"
      ? null
      : await options.extraction.extract({
          documentType: declared.documentType,
          fixtureKey,
          bytes,
          contentType: declared.contentType,
        });
    try {
      await options.storage.put(quarantineBucket, declared.objectKey, bytes, declared.contentType);
    } catch {
      reply.code(400).send({ error: "invalid", feedback: "Retry the upload." });
      return;
    }
    const finished = await options.captures.finish({
      intakeId,
      captureId,
      byteSize: bytes.length,
      detectedType: detected,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      scan,
      extraction,
    });
    send(reply, finished);
  }

  async function ownedIntake(
    request: { headers: { authorization?: string; "x-membership-id"?: string | string[] }; params: unknown },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  ): Promise<{ actorUserId: string; membershipId: string; intakeId: string } | undefined> {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return undefined;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return undefined;
    }
    const membershipId = headerValue(request.headers["x-membership-id"]);
    const intakeId = routeId(request.params, "intakeId");
    if (!membershipId || !routeUuid.test(membershipId) || !intakeId) {
      reply.code(400).send({ error: "invalid" });
      return undefined;
    }
    return { actorUserId: authenticated.principal.appUserId, membershipId, intakeId };
  }
}

export async function prepareIntakeSubmit(
  captures: DocumentCaptureRepository,
  intakeId: string,
  body: {
    confirmNames?: boolean;
    givenNameConfirmed?: boolean;
    firstName?: string | null;
    lastName?: string | null;
    answers?: Record<string, string>;
    documentType?: "PASSPORT" | "NATIONAL_ID" | "RESIDENCE_PERMIT" | "OTHER";
    issuingCountry?: string;
    expiryDate?: string;
    documentNumber?: string;
  },
): Promise<{ ok: true } | { ok: false; error: string; feedback?: string }> {
  const result = await captures.prepareSubmit({
    intakeId,
    confirmNames: body.confirmNames,
    givenNameConfirmed: body.givenNameConfirmed,
    firstName: body.firstName,
    lastName: body.lastName,
    dateOfBirth: body.answers?.date_of_birth ?? null,
    documentType: body.documentType,
    issuingCountry: body.issuingCountry,
    expiryDate: body.expiryDate,
    documentNumber: body.documentNumber,
  });
  if (result.status === "ok" || result.status === "not_found") {
    return { ok: true };
  }
  const reason = "reason" in result ? result.reason : "invalid";
  return { ok: false, error: reason, feedback: feedbackText(reason) };
}

function feedbackText(reason: string | undefined): string | undefined {
  if (reason === "image_blurry") {
    return "image blurry";
  }
  if (reason === "back_missing") {
    return "back of document missing";
  }
  if (reason === "retry") {
    return "Retry the upload.";
  }
  if (reason === "given_name_review_required") {
    return "Confirm the first name or correct it before saving.";
  }
  return undefined;
}

function send(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, result: FormResult<CaptureReview | { captureId: string; objectKey: string }>): void {
  if (result.status === "ok") {
    const value = result.value;
    if ("objectKey" in value) {
      reply.code(200).send({ captureId: value.captureId });
      return;
    }
    reply.code(200).send(publicReview(value));
    return;
  }
  const status = result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : result.status === "invalid" ? 400 : 403;
  const reason = "reason" in result ? result.reason : result.status;
  reply.code(status).send({ error: reason, feedback: feedbackText(reason) });
}

function publicReview(review: CaptureReview): CaptureReview {
  return review;
}

function slotBody(body: unknown): { documentType: string; side: "FRONT" | "BACK"; contentType: string; byteSize: number } | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const value = body as { documentType?: unknown; side?: unknown; contentType?: unknown; byteSize?: unknown };
  if (value.side !== "FRONT" && value.side !== "BACK") {
    return null;
  }
  if (typeof value.documentType !== "string" || typeof value.contentType !== "string" || typeof value.byteSize !== "number") {
    return null;
  }
  return { documentType: value.documentType, side: value.side, contentType: value.contentType, byteSize: value.byteSize };
}

function routeId(params: unknown, key: string): string | undefined {
  if (typeof params !== "object" || params === null || !(key in params)) {
    return undefined;
  }
  const value = (params as Record<string, unknown>)[key];
  return typeof value === "string" && routeUuid.test(value) ? value : undefined;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}
