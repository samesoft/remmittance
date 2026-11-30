import { moneyAmountSchema, repaymentSchema } from "@remit/contracts";
import type { FinanceRepository, FinanceResult, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type FinanceRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  finance: FinanceRepository;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerFinanceRoutes(app: FastifyInstance, options: FinanceRouteOptions): void {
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

  function idempotencyKey(header: string | string[] | undefined): string | undefined {
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) {
      return undefined;
    }
    const trimmed = value.trim();
    if (trimmed.length < 1 || trimmed.length > 200) {
      return undefined;
    }
    return trimmed;
  }

  function routeId(params: unknown, key: string): string | undefined {
    if (typeof params !== "object" || params === null || !(key in params)) {
      return undefined;
    }
    const value = (params as Record<string, unknown>)[key];
    return typeof value === "string" && routeUuid.test(value) ? value : undefined;
  }

  app.post("/main-agents/:mainAgentId/top-ups", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!caller.platformRoles.includes("PLATFORM_FINANCE")) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = routeId(request.params, "mainAgentId");
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = moneyAmountSchema.safeParse(request.body);
    if (!mainAgentId || !key || !parsed.success || parsed.data.amountMinor <= 0) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.mainAgentId && parsed.data.mainAgentId !== mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendResult(
      reply,
      await options.finance.topUp({
        actorUserId: caller.appUserId,
        mainAgentId,
        amountMinor: BigInt(parsed.data.amountMinor),
        currencyCode: parsed.data.currencyCode,
        idempotencyKey: key,
      }),
    );
  });

  async function remittanceCommand(
    request: {
      headers: { authorization?: string; "idempotency-key"?: string | string[] };
      params: unknown;
    },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    command: FinanceRepository["reserve"],
  ): Promise<void> {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params, "remittanceId");
    const key = idempotencyKey(request.headers["idempotency-key"]);
    if (!remittanceId || !key) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await command({
        actorUserId: caller.appUserId,
        remittanceId,
        idempotencyKey: key,
      }),
    );
  }

  app.post("/remittances/:remittanceId/reservation", async (request, reply) => {
    await remittanceCommand(request, reply, (input) => options.finance.reserve(input));
  });

  app.post("/remittances/:remittanceId/capture", async (request, reply) => {
    await remittanceCommand(request, reply, (input) => options.finance.capture(input));
  });

  app.post("/remittances/:remittanceId/release", async (request, reply) => {
    await remittanceCommand(request, reply, (input) => options.finance.release(input));
  });

  app.post("/remittances/:remittanceId/payout", async (request, reply) => {
    await remittanceCommand(request, reply, (input) => options.finance.recordPayout(input));
  });

  app.post("/remittances/:remittanceId/reversal", async (request, reply) => {
    await remittanceCommand(request, reply, (input) => options.finance.reverse(input));
  });

  app.post("/remittances/:remittanceId/repayments", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!caller.platformRoles.includes("PLATFORM_FINANCE")) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const remittanceId = routeId(request.params, "remittanceId");
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = repaymentSchema.safeParse(request.body);
    if (!remittanceId || !key || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.finance.repay({
        actorUserId: caller.appUserId,
        remittanceId,
        amountMinor: BigInt(parsed.data.amountMinor),
        reference: parsed.data.reference,
        idempotencyKey: key,
      }),
    );
  });
}
