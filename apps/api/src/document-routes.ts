import { documentReviewSchema, documentUploadSchema } from "@remit/contracts";
import type { DocumentRepository, FinanceResult, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { detectDocumentType, downloadName } from "./file-type";
import type { DocumentScanner } from "./scanner";
import { finalBucket, quarantineBucket, type ObjectStorage } from "./storage";

type DocumentRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  documents: DocumentRepository;
  storage: ObjectStorage;
  scanner: DocumentScanner;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fileContentTypes = ["application/pdf", "image/jpeg", "image/png", "application/octet-stream"];
const maxBytes = 10_485_760;

export function registerDocumentRoutes(app: FastifyInstance, options: DocumentRouteOptions): void {
  for (const contentType of fileContentTypes) {
    app.addContentTypeParser(contentType, { parseAs: "buffer", bodyLimit: maxBytes }, (_request, body, done) => {
      done(null, body);
    });
  }

  async function principal(
    request: { headers: { authorization?: string } },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  ): Promise<Principal | undefined> {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return undefined;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return undefined;
    }
    return authenticated.principal;
  }

  function sendResult(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: FinanceResult<unknown>,
  ): void {
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    const status =
      result.status === "not_found"
        ? 404
        : result.status === "conflict"
          ? 409
          : result.status === "invalid"
            ? 400
            : 403;
    const error =
      result.status === "inactive"
        ? "inactive"
        : result.status === "not_found"
          ? "not_found"
          : result.status === "conflict"
            ? "conflict"
            : result.status === "invalid"
              ? "invalid_request"
              : "forbidden";
    reply.code(status).send({ error });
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

  app.post("/customers/:customerId/documents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const parsed = documentUploadSchema.safeParse(request.body);
    if (!customerId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.documents.openUpload({
        actorUserId: caller.appUserId,
        customerId,
        ...parsed.data,
      }),
    );
  });

  app.post("/customers/:customerId/documents/:documentId/replacement", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const documentId = routeId(request.params, "documentId");
    const parsed = documentUploadSchema.safeParse(request.body);
    if (!customerId || !documentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.documents.openUpload({
        actorUserId: caller.appUserId,
        customerId,
        previousDocumentId: documentId,
        ...parsed.data,
      }),
    );
  });

  app.put("/document-uploads", { bodyLimit: maxBytes, logLevel: "silent" }, async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const token = headerValue(request.headers["upload-token"]);
    if (!token || !Buffer.isBuffer(request.body)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.documents.finishUpload(
        {
          actorUserId: caller.appUserId,
          token,
          bytes: request.body,
          detectedType: detectDocumentType(request.body),
        },
        {
          writeQuarantine: (objectKey, bytes, contentType) =>
            options.storage.put(quarantineBucket, objectKey, bytes, contentType),
          promote: (objectKey, bytes, contentType) =>
            options.storage.put(finalBucket, objectKey, bytes, contentType),
          scan: () => options.scanner.scan(request.body as Buffer),
        },
      ),
    );
  });

  app.get("/customers/:customerId/documents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    if (!customerId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.documents.list({ actorUserId: caller.appUserId, customerId }));
  });

  app.get(
    "/customers/:customerId/documents/:documentId/file",
    { logLevel: "silent" },
    async (request, reply) => {
      const caller = await principal(request, reply);
      if (!caller) {
        return;
      }
      const customerId = routeId(request.params, "customerId");
      const documentId = routeId(request.params, "documentId");
      if (!customerId || !documentId) {
        reply.code(400).send({ error: "invalid_request" });
        return;
      }
      const result = await options.documents.read({
        actorUserId: caller.appUserId,
        customerId,
        documentId,
        readFinal: (objectKey) => options.storage.read(finalBucket, objectKey),
      });
      if (result.status !== "ok") {
        sendResult(reply, result);
        return;
      }
      reply
        .header("Cache-Control", "no-store")
        .header("Pragma", "no-cache")
        .header("X-Content-Type-Options", "nosniff")
        .header(`Content-Disposition`, `attachment; filename="${downloadName(result.value.contentType)}"`)
        .type(result.value.contentType)
        .send(result.value.bytes);
    },
  );

  app.post("/customers/:customerId/documents/:documentId/review", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const documentId = routeId(request.params, "documentId");
    const parsed = documentReviewSchema.safeParse(request.body);
    if (!customerId || !documentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.documents.review({
        actorUserId: caller.appUserId,
        customerId,
        documentId,
        decision: parsed.data.decision,
      }),
    );
  });

  app.post("/customers/:customerId/documents/:documentId/scan", { logLevel: "silent" }, async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const documentId = routeId(request.params, "documentId");
    if (!customerId || !documentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.documents.rescan(
        {
          actorUserId: caller.appUserId,
          customerId,
          documentId,
        },
        {
          readQuarantine: (objectKey) => options.storage.read(quarantineBucket, objectKey),
          detect: detectDocumentType,
          promote: (objectKey, bytes, contentType) =>
            options.storage.put(finalBucket, objectKey, bytes, contentType),
          scan: (bytes) => options.scanner.scan(bytes),
        },
      ),
    );
  });
}
