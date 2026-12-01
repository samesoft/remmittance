import { platformCompanySchema, registerMainAgentSchema } from "@remit/contracts";
import type { PlatformRepository, Principal, RegistrationReceipt } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import type { InvitationDelivery } from "./invitation-mail";

type PlatformRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  platform: PlatformRepository;
  deliverInvitation: InvitationDelivery;
};

const agentId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerPlatformRoutes(app: FastifyInstance, options: PlatformRouteOptions): void {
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
    if (!authenticated.principal.platformRoles.includes("PLATFORM_ADMIN")) {
      reply.code(403).send({ error: "forbidden" });
      return undefined;
    }
    return authenticated.principal;
  }

  function sendWrite(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: { status: string; value?: unknown },
    successCode: number,
  ): void {
    if (result.status === "ok") {
      reply.code(successCode).send(result.value);
      return;
    }
    const status = result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : 400;
    const error =
      result.status === "not_found"
        ? "not_found"
        : result.status === "conflict"
          ? "conflict"
          : "invalid_request";
    reply.code(status).send({ error });
  }

  app.get("/platform/company", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    reply.code(200).send({ company: await options.platform.readCompany() });
  });

  app.put("/platform/company", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = platformCompanySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.platform.saveCompany(caller.appUserId, parsed.data), 200);
  });

  app.get("/platform/main-agents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    reply.code(200).send({ mainAgents: await options.platform.listAgents() });
  });

  app.post("/platform/main-agents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = registerMainAgentSchema.safeParse(request.body);
    if (!key || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.registerAgent(caller.appUserId, key, parsed.data);
    if (result.status !== "ok") {
      sendWrite(reply, result, 201);
      return;
    }
    const deliveryStatus = result.value.replay
      ? result.value.deliveryStatus
      : await deliver(options, result.value);
    reply.code(result.value.replay ? 200 : 201).send(publicRegistration(result.value, deliveryStatus));
  });

  app.get("/platform/main-agents/:mainAgentId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const agent = await options.platform.readAgent(mainAgentId);
    if (!agent) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(agent);
  });

  app.post("/platform/main-agents/:mainAgentId/activation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.platform.activateAgent(caller.appUserId, mainAgentId), 200);
  });

  app.post("/platform/main-agents/:mainAgentId/suspension", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.platform.suspendAgent(caller.appUserId, mainAgentId), 200);
  });

  app.post("/platform/main-agents/:mainAgentId/invitation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const issued = await options.platform.reissueInvitation(mainAgentId);
    if (issued.status !== "ok") {
      sendWrite(reply, issued, 200);
      return;
    }
    const sent = await options.deliverInvitation({
      to: issued.value.email,
      agentName: issued.value.agentName,
      token: issued.value.token,
    });
    const deliveryStatus = await options.platform.recordDelivery(issued.value.invitationId, sent.delivered);
    const agent = await options.platform.readAgent(mainAgentId);
    reply.code(200).send({ ...agent, deliveryStatus });
  });
}

async function deliver(
  options: PlatformRouteOptions,
  receipt: RegistrationReceipt,
): Promise<string> {
  if (!receipt.token) {
    return receipt.deliveryStatus;
  }
  const sent = await options.deliverInvitation({
    to: receipt.administratorEmail,
    agentName: receipt.agent.legalName,
    token: receipt.token,
  });
  return options.platform.recordDelivery(receipt.invitationId, sent.delivered);
}

function publicRegistration(receipt: RegistrationReceipt, deliveryStatus: string) {
  return {
    id: receipt.agent.id,
    code: receipt.agent.code,
    legalName: receipt.agent.legalName,
    countryCode: receipt.agent.countryCode,
    status: receipt.agent.status,
    inviteState:
      deliveryStatus === "FAILED" ? "failed" : deliveryStatus === "SENT" ? "sent" : receipt.agent.inviteState,
    fundingLabel: receipt.agent.fundingLabel,
    invitationId: receipt.invitationId,
    deliveryStatus,
    replay: receipt.replay,
  };
}

function idempotencyKey(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return value && /^[A-Za-z0-9._:-]{8,200}$/.test(value) ? value : undefined;
}

function routeId(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null || !("mainAgentId" in params)) {
    return undefined;
  }
  const value = (params as { mainAgentId?: unknown }).mainAgentId;
  return typeof value === "string" && agentId.test(value) ? value : undefined;
}
