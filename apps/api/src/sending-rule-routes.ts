import {
  customerLimitDraftSchema,
  purposeLabelSchema,
  sendingRuleDraftSchema,
  transferPurposeSchema,
} from "@remit/contracts";
import type { Principal, SendingRulesRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type SendingRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  sendingRules: SendingRulesRepository;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerSendingRuleRoutes(app: FastifyInstance, options: SendingRouteOptions): void {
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

  function send(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, result: { status: string; reason?: string; field?: string; value?: unknown }): void {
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
    reply.code(400).send(result.field ? { error: result.reason ?? "invalid", field: result.field } : { error: result.reason ?? "invalid" });
  }

  app.get("/sending-rules/countries", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = (request.query as { mainAgentId?: string }).mainAgentId;
    if (!caller || !mainAgentId || !routeUuid.test(mainAgentId)) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.listAgentCountries(caller.appUserId, mainAgentId));
  });

  app.get("/sending-rules", async (request, reply) => {
    const caller = await principal(request, reply);
    const mainAgentId = (request.query as { mainAgentId?: string }).mainAgentId;
    if (!caller || !mainAgentId || !routeUuid.test(mainAgentId)) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.listRules(caller.appUserId, mainAgentId));
  });

  app.post("/sending-rules", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = sendingRuleDraftSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.createRule({ actorUserId: caller.appUserId, ...body.data }));
  });

  app.put("/sending-rules/:ruleId", async (request, reply) => {
    const caller = await principal(request, reply);
    const ruleId = routeId(request.params, "ruleId");
    const body = sendingRuleDraftSchema.safeParse(request.body);
    if (!caller || !ruleId || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.updateRule({ actorUserId: caller.appUserId, ruleId, ...body.data }));
  });

  app.delete("/sending-rules/:ruleId", async (request, reply) => {
    const caller = await principal(request, reply);
    const ruleId = routeId(request.params, "ruleId");
    if (!caller || !ruleId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.removeRule(caller.appUserId, ruleId));
  });

  app.post("/sending-rules/:ruleId/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    const ruleId = routeId(request.params, "ruleId");
    if (!caller || !ruleId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.publishRule(caller.appUserId, ruleId));
  });

  app.get("/customers/:customerId/sending-limits", async (request, reply) => {
    const caller = await principal(request, reply);
    const customerId = routeId(request.params, "customerId");
    if (!caller || !customerId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.readCustomer(caller.appUserId, customerId));
  });

  app.post("/customers/:customerId/sending-limits", async (request, reply) => {
    const caller = await principal(request, reply);
    const customerId = routeId(request.params, "customerId");
    const body = customerLimitDraftSchema.safeParse(request.body);
    if (!caller || !customerId || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.proposeLimit({ actorUserId: caller.appUserId, customerId, ...body.data }));
  });

  app.post("/customer-sending-limits/:limitId/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    const limitId = routeId(request.params, "limitId");
    if (!caller || !limitId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.publishLimit(caller.appUserId, limitId));
  });

  app.get("/transfer-purposes", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    send(reply, await options.sendingRules.listPurposes(caller.appUserId));
  });

  app.put("/transfer-purposes/:code", async (request, reply) => {
    const caller = await principal(request, reply);
    const code = (request.params as { code?: string }).code ?? "";
    const body = purposeLabelSchema.safeParse(request.body);
    if (!caller || !/^[A-Z][A-Z0-9_]{1,40}$/.test(code) || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.renamePurpose(caller.appUserId, code, body.data.label));
  });

  app.post("/transfers/:remittanceId/purpose", async (request, reply) => {
    const caller = await principal(request, reply);
    const remittanceId = routeId(request.params, "remittanceId");
    const body = transferPurposeSchema.safeParse(request.body);
    if (!caller || !remittanceId || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.sendingRules.recordPurpose({
      actorUserId: caller.appUserId,
      remittanceId,
      code: body.data.code,
      explanation: body.data.explanation ?? null,
    }));
  });
}

function routeId(params: unknown, key: string): string | undefined {
  const value = (params as Record<string, string | undefined>)[key];
  return value && routeUuid.test(value) ? value : undefined;
}
