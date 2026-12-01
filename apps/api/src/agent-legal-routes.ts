import {
  agentRequirementSchema,
  effectiveRequirementQuerySchema,
  mainLegalProfileSchema,
  organizationRegistrationSchema,
  registrationDocumentSchema,
  subLegalProfileSchema,
} from "@remit/contracts";
import type { AgentLegalRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type AgentLegalRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  agentLegal: AgentLegalRepository;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function platformAdmin(caller: Principal): boolean {
  return caller.platformRoles.includes("PLATFORM_ADMIN");
}

function editsMain(caller: Principal, mainAgentId: string): boolean {
  return (
    platformAdmin(caller) ||
    caller.memberships.some(
      (membership) =>
        membership.mainAgentId === mainAgentId &&
        (membership.role === "MAIN_ADMIN" || membership.role === "MAIN_AGENT_ADMIN"),
    )
  );
}

function editsSub(caller: Principal, mainAgentId: string, subAgentId: string): boolean {
  return (
    editsMain(caller, mainAgentId) ||
    caller.memberships.some(
      (membership) =>
        membership.subAgentId === subAgentId &&
        (membership.role === "BRANCH_ADMIN" || membership.role === "SUB_AGENT_ADMIN"),
    )
  );
}

export function registerAgentLegalRoutes(app: FastifyInstance, options: AgentLegalRouteOptions): void {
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

  function send(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: { status: string; value?: unknown; reason?: string },
  ): void {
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
      reply.code(409).send({ error: result.reason ?? "conflict" });
      return;
    }
    reply.code(400).send({ error: result.reason ?? "invalid_request" });
  }

  app.get("/agent-requirements/effective", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!platformAdmin(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = effectiveRequirementQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const preview = await options.agentLegal.effectiveChecklist({
      jurisdictionCountry: parsed.data.country,
      jurisdictionRegion: parsed.data.region ?? null,
      jurisdictionBasis: parsed.data.basis,
      entityType: parsed.data.entity,
      legalRelationship: parsed.data.relationship ?? null,
    });
    reply.code(200).send(preview);
  });

  app.get("/agent-requirements", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!platformAdmin(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send(await options.agentLegal.listRequirements());
  });

  app.post("/agent-requirements", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!platformAdmin(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = agentRequirementSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.agentLegal.createRequirement(caller.appUserId, {
      ...parsed.data,
      demonstration: parsed.data.demonstration ?? false,
      legalRelationship: parsed.data.legalRelationship ?? null,
      expiryRestriction: parsed.data.expiryRestriction ?? "NONE",
    }));
  });

  app.get("/agent-requirements/:versionId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!platformAdmin(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const params = request.params as { versionId?: string };
    if (!params.versionId || !routeUuid.test(params.versionId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const version = await options.agentLegal.readRequirement(params.versionId);
    if (!version) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(version);
  });

  app.post("/agent-requirements/:versionId/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!platformAdmin(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const params = request.params as { versionId?: string };
    if (!params.versionId || !routeUuid.test(params.versionId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.agentLegal.publishRequirement(caller.appUserId, params.versionId));
  });

  app.get("/main-agents/:mainAgentId/legal-profile", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { mainAgentId?: string };
    if (!params.mainAgentId || !routeUuid.test(params.mainAgentId) || !editsMain(caller, params.mainAgentId)) {
      reply.code(params.mainAgentId && routeUuid.test(params.mainAgentId) ? 403 : 400).send({
        error: params.mainAgentId && routeUuid.test(params.mainAgentId) ? "forbidden" : "invalid_request",
      });
      return;
    }
    const profile = await options.agentLegal.readMainProfile(params.mainAgentId);
    if (!profile) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(profile);
  });

  app.put("/main-agents/:mainAgentId/legal-profile", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { mainAgentId?: string };
    if (!params.mainAgentId || !routeUuid.test(params.mainAgentId) || !editsMain(caller, params.mainAgentId)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = mainLegalProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.agentLegal.saveMainProfile(caller.appUserId, params.mainAgentId, parsed.data));
  });

  app.post("/main-agents/:mainAgentId/registrations", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { mainAgentId?: string };
    if (!params.mainAgentId || !routeUuid.test(params.mainAgentId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const parsed = organizationRegistrationSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.subAgentId) {
      const outlet = await options.agentLegal.readSubProfile(parsed.data.subAgentId);
      if (!outlet || outlet.mainAgentId !== params.mainAgentId || !editsSub(caller, params.mainAgentId, parsed.data.subAgentId)) {
        reply.code(403).send({ error: "forbidden" });
        return;
      }
    } else if (!editsMain(caller, params.mainAgentId)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    send(reply, await options.agentLegal.recordRegistration(caller.appUserId, {
      ...parsed.data,
      mainAgentId: params.mainAgentId,
      subAgentId: parsed.data.subAgentId ?? null,
    }));
  });

  app.post("/main-agents/:mainAgentId/registrations/:registrationId/documents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { mainAgentId?: string; registrationId?: string };
    if (!params.mainAgentId || !params.registrationId || !routeUuid.test(params.mainAgentId) || !routeUuid.test(params.registrationId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const parsed = registrationDocumentSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const owner = await options.agentLegal.registrationContext(params.registrationId);
    if (!owner || owner.mainAgentId !== params.mainAgentId) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    const allowed = owner.subAgentId
      ? editsSub(caller, owner.mainAgentId, owner.subAgentId)
      : editsMain(caller, owner.mainAgentId);
    if (!allowed) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    send(reply, await options.agentLegal.linkDocument(caller.appUserId, {
      registrationId: params.registrationId,
      documentCode: parsed.data.documentCode,
      fileName: parsed.data.fileName,
    }));
  });

  app.get("/sub-agents/:subAgentId/legal-profile", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { subAgentId?: string };
    if (!params.subAgentId || !routeUuid.test(params.subAgentId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const profile = await options.agentLegal.readSubProfile(params.subAgentId);
    if (!profile) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (!editsSub(caller, profile.mainAgentId, profile.id)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send(profile);
  });

  app.put("/sub-agents/:subAgentId/legal-profile", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { subAgentId?: string };
    if (!params.subAgentId || !routeUuid.test(params.subAgentId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const existing = await options.agentLegal.readSubProfile(params.subAgentId);
    if (!existing) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (!editsSub(caller, existing.mainAgentId, existing.id)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = subLegalProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.agentLegal.saveSubProfile(caller.appUserId, params.subAgentId, parsed.data));
  });
}
