import {
  destinationLimitPreviewSchema,
  destinationLimitSaveSchema,
  destinationReviewDecisionSchema,
} from "@remit/contracts";
import type { DestinationLimitRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type DestinationLimitRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  destinationLimits: DestinationLimitRepository;
};

const mainAdminRoles = ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"] as const;
const resourceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerDestinationLimitRoutes(app: FastifyInstance, options: DestinationLimitRouteOptions): void {
  app.get("/agent/destination-limits", async (request, reply) => {
    const selected = await mainAgent(options, request, reply);
    if (!selected) {
      return;
    }
    const result = await options.destinationLimits.read(selected.principal.appUserId, selected.membership.mainAgentId);
    sendResult(reply, result);
  });

  app.put("/agent/destination-limits", async (request, reply) => {
    const selected = await mainAgent(options, request, reply);
    if (!selected) {
      return;
    }
    const parsed = destinationLimitSaveSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.destinationLimits.save(
      selected.principal.appUserId,
      selected.membership.mainAgentId,
      parsed.data.countryCode,
      parsed.data.limitMinor,
      parsed.data.monthlyLimitMinor ?? null,
    );
    sendResult(reply, result);
  });

  app.delete("/agent/destination-limits/:code", async (request, reply) => {
    const selected = await mainAgent(options, request, reply);
    if (!selected) {
      return;
    }
    const code = (request.params as { code?: string }).code ?? "";
    if (!/^[A-Za-z]{2}$/.test(code)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.destinationLimits.remove(
      selected.principal.appUserId,
      selected.membership.mainAgentId,
      code.toUpperCase(),
    );
    sendResult(reply, result);
  });

  app.post("/agent/destination-limits/reviews/:reviewId", async (request, reply) => {
    const selected = await mainAgent(options, request, reply);
    if (!selected) {
      return;
    }
    const reviewId = (request.params as { reviewId?: string }).reviewId ?? "";
    const parsed = destinationReviewDecisionSchema.safeParse(request.body);
    if (!resourceId.test(reviewId) || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.destinationLimits.decide({
      actorUserId: selected.principal.appUserId,
      reviewId,
      action: parsed.data.action,
      reason: parsed.data.reason,
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden", message: "The person who sent this transfer cannot approve or reject it." });
      return;
    }
    sendResult(reply, result);
  });

  app.post("/transfers/destination-limit-preview", async (request, reply) => {
    const selected = await member(options, request, reply);
    if (!selected) {
      return;
    }
    const parsed = destinationLimitPreviewSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.destinationLimits.preview(
      selected.principal.appUserId,
      selected.membership.mainAgentId,
      parsed.data.countryCode,
      parsed.data.sourceAmountMinor,
      parsed.data.currencyCode,
      parsed.data.senderCustomerId ?? null,
    );
    if (result.status === "not_ready") {
      reply.code(200).send({
        restricted: false,
        exceeded: false,
        perTransactionExceeded: false,
        monthlyExceeded: false,
        limitMinor: null,
        monthlyLimitMinor: null,
        priorMinor: null,
        currencyCode: parsed.data.currencyCode,
      });
      return;
    }
    sendResult(reply, result);
  });
}

async function mainAgent(
  options: DestinationLimitRouteOptions,
  request: { headers: { authorization?: string; "x-membership-id"?: string | string[] } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<{ principal: Principal; membership: Principal["memberships"][number] } | undefined> {
  const selected = await member(options, request, reply);
  if (!selected) {
    return undefined;
  }
  if (!mainAdminRoles.includes(selected.membership.role as (typeof mainAdminRoles)[number])) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return selected;
}

async function member(
  options: DestinationLimitRouteOptions,
  request: { headers: { authorization?: string; "x-membership-id"?: string | string[] } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<{ principal: Principal; membership: Principal["memberships"][number] } | undefined> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status === "unauthorized") {
    reply.code(401).send({ error: "unauthorized" });
    return undefined;
  }
  if (authenticated.status === "forbidden") {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  const header = request.headers["x-membership-id"];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value || !resourceId.test(value)) {
    reply.code(400).send({ error: "invalid_request" });
    return undefined;
  }
  const membership = authenticated.principal.memberships.find((item) => item.id === value);
  if (!membership) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return { principal: authenticated.principal, membership };
}

function sendResult(
  reply: { code: (status: number) => { send: (body: unknown) => void } },
  result: { status: string; value?: unknown },
): void {
  if (result.status === "ok") {
    reply.code(200).send(result.value);
    return;
  }
  if (result.status === "not_ready") {
    reply.code(400).send({
      error: "not_ready",
      message: "Restricted countries are not ready because the server has not been updated yet.",
    });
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
  if (result.status === "invalid") {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  reply.code(403).send({ error: "forbidden" });
}
