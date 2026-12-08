import {
  createPlatformUserSchema,
  menuRoleSchema,
  platformCompanySchema,
  mainAgentTemporaryPasswordSchema,
  registerMainAgentSchema,
  setPlatformRoleSchema,
  updateMainAgentSchema,
  updatePlatformSignInSchema,
  payoutOtpSettingSchema,
  updateRoleMenusSchema,
} from "@remit/contracts";
import type { PlatformRepository, Principal } from "@remit/db";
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

  app.get("/role-menus", async (request, reply) => {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (authenticated.status !== "active") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const requested = menuRole(request.query);
    if (!requested) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const caller = authenticated.principal;
    if (!caller.platformRoles.includes("PLATFORM_ADMIN") && !holdsMenuRole(caller, requested)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send({ role: requested, hrefs: await options.platform.readRoleMenus(requested) });
  });

  app.get("/platform/payout-otp", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    reply.code(200).send({ enabled: await options.platform.readPayoutOtp() });
  });

  app.put("/platform/payout-otp", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = payoutOtpSettingSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.setPayoutOtp(caller.appUserId, parsed.data.enabled);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(reply, result, 200);
  });

  app.put("/platform/role-menus", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = updateRoleMenusSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.replaceRoleMenus(caller.appUserId, parsed.data.role, parsed.data.hrefs);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.put("/platform/users/:appUserId/role", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const appUserId = userId(request.params);
    const parsed = setPlatformRoleSchema.safeParse(request.body);
    if (!appUserId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.setSinglePlatformRole(caller.appUserId, appUserId, parsed.data.role);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/platform/users", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    reply.code(200).send({ users: await options.platform.listPlatformUsers(caller.appUserId) });
  });

  app.post("/platform/users", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = createPlatformUserSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.provisionPlatformUser(caller.appUserId, parsed.data);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "conflict" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    reply.code(201).send({
      appUserId: result.value.appUserId,
      name: result.value.name,
      username: result.value.username,
      email: result.value.email,
      role: result.value.role,
    });
  });

  app.patch("/platform/users/:appUserId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const appUserId = userId(request.params);
    const parsed = updatePlatformSignInSchema.safeParse(request.body);
    if (!appUserId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.updatePlatformSignIn(caller.appUserId, appUserId, parsed.data);
    if (result.status === "current_password") {
      reply.code(400).send({ error: "current_password" });
      return;
    }
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "conflict" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    reply.code(200).send(result.value);
  });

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
    reply.code(result.value.replay ? 200 : 201).send(publicRegistration(result.value));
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

  app.patch("/platform/main-agents/:mainAgentId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    const parsed = updateMainAgentSchema.safeParse(request.body);
    if (!mainAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.platform.updateAgent(caller.appUserId, mainAgentId, parsed.data), 200);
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

  app.delete("/platform/main-agents/:mainAgentId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.platform.deleteAgent(caller.appUserId, mainAgentId);
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "has_transactions" });
      return;
    }
    sendWrite(reply, result, 200);
  });

  app.post("/platform/main-agents/:mainAgentId/temporary-password", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentId = routeId(request.params);
    const parsed = mainAgentTemporaryPasswordSchema.safeParse(request.body);
    if (!mainAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.platform.setTemporaryPassword(caller.appUserId, mainAgentId, parsed.data), 200);
  });
}

function publicRegistration(receipt: {
  agent: { id: string; code: string; legalName: string; countryCode: string; status: string; signInState: string; fundingLabel: string };
  username: string;
  replay: boolean;
}) {
  return {
    id: receipt.agent.id,
    code: receipt.agent.code,
    legalName: receipt.agent.legalName,
    countryCode: receipt.agent.countryCode,
    status: receipt.agent.status,
    signInState: receipt.agent.signInState,
    fundingLabel: receipt.agent.fundingLabel,
    username: receipt.username,
    replay: receipt.replay,
  };
}

function idempotencyKey(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return value && /^[A-Za-z0-9._:-]{8,200}$/.test(value) ? value : undefined;
}

function menuRole(query: unknown): string | undefined {
  const value = typeof query === "object" && query !== null && "role" in query ? (query as { role?: unknown }).role : "";
  const parsed = menuRoleSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function holdsMenuRole(caller: Principal, role: string): boolean {
  if (role === "PLATFORM_ADMIN" || role === "PLATFORM_FINANCE" || role === "PLATFORM_COMPLIANCE") {
    return caller.platformRoles.includes(role);
  }
  return caller.memberships.some((membership) => {
    if (role === "MAIN_AGENT_ADMIN") {
      return membership.role === "MAIN_AGENT_ADMIN" || membership.role === "MAIN_ADMIN";
    }
    if (role === "SUB_AGENT_ADMIN") {
      return membership.role === "SUB_AGENT_ADMIN" || membership.role === "BRANCH_ADMIN";
    }
    return membership.role === role;
  });
}

function userId(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null || !("appUserId" in params)) {
    return undefined;
  }
  const value = (params as { appUserId?: unknown }).appUserId;
  return typeof value === "string" && agentId.test(value) ? value : undefined;
}

function routeId(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null || !("mainAgentId" in params)) {
    return undefined;
  }
  const value = (params as { mainAgentId?: unknown }).mainAgentId;
  return typeof value === "string" && agentId.test(value) ? value : undefined;
}
