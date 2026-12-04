import type { ExchangeRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { marketRate } from "./market-rate";

type ExchangeRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  exchange: ExchangeRepository;
};

const mainAdminRoles = ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"] as const;
const resourceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerExchangeRoutes(app: FastifyInstance, options: ExchangeRouteOptions): void {
  app.get("/agent/exchange", async (request, reply) => {
    const selected = await caller(options, request, reply);
    if (!selected) {
      return;
    }
    const result = await options.exchange.read(selected.principal.appUserId, selected.membership.mainAgentId);
    if (result.status !== "ok") {
      sendFailure(reply, result.status, result.status === "not_ready" ? "not_ready" : undefined);
      return;
    }
    const market = await marketRate(result.value.currencyCode);
    reply.code(200).send({ ...result.value, marketRate: market.rate, marketAt: market.at });
  });

  app.put("/agent/exchange", async (request, reply) => {
    const selected = await caller(options, request, reply);
    if (!selected) {
      return;
    }
    const rate = typeof request.body === "object" && request.body !== null && "rate" in request.body && typeof request.body.rate === "string"
      ? request.body.rate
      : "";
    const result = await options.exchange.set(selected.principal.appUserId, selected.membership.mainAgentId, rate);
    if (result.status !== "ok") {
      const reason = result.status === "invalid" ? result.reason : result.status === "not_ready" ? "not_ready" : result.status;
      sendFailure(reply, result.status, reason);
      return;
    }
    const market = await marketRate(result.value.currencyCode);
    reply.code(200).send({ ...result.value, marketRate: market.rate, marketAt: market.at });
  });
}

async function caller(
  options: ExchangeRouteOptions,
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
  if (!membership || !mainAdminRoles.includes(membership.role as (typeof mainAdminRoles)[number])) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return { principal: authenticated.principal, membership };
}

function sendFailure(
  reply: { code: (status: number) => { send: (body: unknown) => void } },
  status: string,
  reason: string | undefined,
): void {
  if (status === "not_ready") {
    reply.code(400).send({ error: "not_ready", message: "The exchange rate cannot be saved because the server has not been updated yet." });
    return;
  }
  if (status === "not_found") {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  if (status === "invalid") {
    reply.code(400).send({ error: reason ?? "invalid_request" });
    return;
  }
  reply.code(403).send({ error: "forbidden" });
}
