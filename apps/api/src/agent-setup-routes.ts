import {
  agentLegalDecisionSchema,
  agentReviewGrantSchema,
  agentSetupDraftSchema,
  agentSetupRegistrationSchema,
  agentSetupUploadSchema,
} from "@remit/contracts";
import type { AgentLegalResult, AgentSetupRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { detectDocumentType, downloadName } from "./file-type";
import type { DocumentScanner } from "./scanner";
import { finalBucket, quarantineBucket, type ObjectStorage } from "./storage";

type AgentSetupRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  agentSetup: AgentSetupRepository;
  storage?: ObjectStorage;
  scanner?: DocumentScanner;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fileContentTypes = ["application/pdf", "image/jpeg", "image/png", "application/octet-stream"];
const maxBytes = 10_485_760;

export function registerAgentSetupRoutes(app: FastifyInstance, options: AgentSetupRouteOptions): void {
  for (const contentType of fileContentTypes) {
    if (!app.hasContentTypeParser(contentType)) {
      app.addContentTypeParser(contentType, { parseAs: "buffer", bodyLimit: maxBytes }, (_request, body, done) => {
        done(null, body);
      });
    }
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

  function send(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, result: AgentLegalResult<unknown>): void {
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: result.reason });
      return;
    }
    reply.code(400).send({ error: result.reason });
  }

  function idFrom(params: unknown, key: string): string | undefined {
    if (typeof params !== "object" || params === null || !(key in params)) {
      return undefined;
    }
    const value = (params as Record<string, unknown>)[key];
    return typeof value === "string" && routeUuid.test(value) ? value : undefined;
  }

  app.get("/main-agents/:mainAgentId/legal-setup", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    if (!caller || !mainAgentId) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.read(caller.appUserId, mainAgentId, null));
  });

  app.put("/main-agents/:mainAgentId/legal-setup", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    const parsed = agentSetupDraftSchema.safeParse(request.body);
    if (!caller || !mainAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.saveDraft(caller.appUserId, { ...parsed.data, mainAgentId, subAgentId: null }));
  });

  app.post("/main-agents/:mainAgentId/legal-setup/submission", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    if (!caller || !mainAgentId) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.submit(caller.appUserId, mainAgentId, null));
  });

  app.post("/main-agents/:mainAgentId/legal-setup/decision", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    const parsed = agentLegalDecisionSchema.safeParse(request.body);
    if (!caller || !mainAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.decide(caller.appUserId, mainAgentId, null, parsed.data.decision, parsed.data.note));
  });

  app.post("/main-agents/:mainAgentId/legal-setup/registrations", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    const parsed = agentSetupRegistrationSchema.safeParse(request.body);
    if (!caller || !mainAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.addRegistration(caller.appUserId, { ...parsed.data, mainAgentId }));
  });

  app.post("/main-agents/:mainAgentId/legal-review-grants", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    const parsed = agentReviewGrantSchema.safeParse(request.body);
    if (!caller || !mainAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.agentSetup.grantReviewer(caller.appUserId, mainAgentId, parsed.data.appUserId));
  });

  app.get("/sub-agents/:subAgentId/legal-setup", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    if (!caller || !subAgentId) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    send(reply, await options.agentSetup.read(caller.appUserId, mainAgentId, subAgentId));
  });

  app.put("/sub-agents/:subAgentId/legal-setup", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    const parsed = agentSetupDraftSchema.safeParse(request.body);
    if (!caller || !subAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    send(reply, await options.agentSetup.saveDraft(caller.appUserId, { ...parsed.data, mainAgentId, subAgentId }));
  });

  app.post("/sub-agents/:subAgentId/legal-setup/submission", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    if (!caller || !subAgentId) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    send(reply, await options.agentSetup.submit(caller.appUserId, mainAgentId, subAgentId));
  });

  app.post("/sub-agents/:subAgentId/legal-setup/registrations", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    const parsed = agentSetupRegistrationSchema.safeParse(request.body);
    if (!caller || !subAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    send(reply, await options.agentSetup.addRegistration(caller.appUserId, { ...parsed.data, mainAgentId, subAgentId }));
  });

  app.post("/sub-agents/:subAgentId/legal-setup/decision", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    const parsed = agentLegalDecisionSchema.safeParse(request.body);
    if (!caller || !subAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    send(reply, await options.agentSetup.decide(caller.appUserId, mainAgentId, subAgentId, parsed.data.decision, parsed.data.note));
  });

  if (!options.storage || !options.scanner) {
    return;
  }
  const storage = options.storage;
  const scanner = options.scanner;

  app.post("/sub-agents/:subAgentId/agent-documents", async (request, reply) => {
    const caller = await principal(request, reply);
    const subAgentId = idFrom(request.params, "subAgentId");
    const parsed = agentSetupUploadSchema.safeParse(request.body);
    if (!caller || !subAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const mainAgentId = await options.agentSetup.mainAgentForSub(subAgentId);
    if (!mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    const opened = await options.agentSetup.openUpload(caller.appUserId, { ...parsed.data, mainAgentId, subAgentId });
    if (opened.status !== "ok") {
      send(reply, opened);
      return;
    }
    reply.code(200).send({ documentId: opened.value.documentId, uploadToken: opened.value.uploadToken, expiresAt: opened.value.expiresAt });
  });

  app.post("/main-agents/:mainAgentId/agent-documents", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = idFrom(request.params, "mainAgentId");
    const parsed = agentSetupUploadSchema.safeParse(request.body);
    if (!caller || !mainAgentId || !parsed.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const opened = await options.agentSetup.openUpload(caller.appUserId, { ...parsed.data, mainAgentId });
    if (opened.status !== "ok") {
      send(reply, opened);
      return;
    }
    reply.code(200).send({ documentId: opened.value.documentId, uploadToken: opened.value.uploadToken, expiresAt: opened.value.expiresAt });
  });

  app.put("/agent-document-uploads", { bodyLimit: maxBytes, logLevel: "silent" }, async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const tokenHeader = request.headers["upload-token"];
    const token = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
    if (!token || !Buffer.isBuffer(request.body)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(
      reply,
      await options.agentSetup.finishUpload(
        caller.appUserId,
        { token, bytes: request.body, detectedType: detectDocumentType(request.body) },
        {
          writeQuarantine: (objectKey, bytes, contentType) => storage.put(quarantineBucket, objectKey, bytes, contentType),
          promote: (objectKey, bytes, contentType) => storage.put(finalBucket, objectKey, bytes, contentType),
          scan: () => scanner.scan(request.body as Buffer),
        },
      ),
    );
  });

  app.get("/main-agents/:mainAgentId/agent-documents/:documentId/file", { logLevel: "silent" }, async (request, reply) => {
    const caller = await principal(request, reply);
    const documentId = idFrom(request.params, "documentId");
    if (!caller || !documentId) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const result = await options.agentSetup.readFile(caller.appUserId, documentId, (objectKey) => storage.read(finalBucket, objectKey));
    if (result.status !== "ok") {
      send(reply, result);
      return;
    }
    reply
      .header("Cache-Control", "no-store")
      .header("Pragma", "no-cache")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", `attachment; filename="${downloadName(result.value.contentType)}"`)
      .type(result.value.contentType)
      .send(result.value.bytes);
  });
}
