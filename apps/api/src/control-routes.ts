import { adjustmentProposeSchema } from "@remit/contracts";
import type { ControlRepository, FinanceResult, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type ControlRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  controls: ControlRepository;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const olderThanPattern = /^[0-9]{1,4} (seconds|minutes|hours)$/;

export function registerControlRoutes(app: FastifyInstance, options: ControlRouteOptions): void {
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

  function routeId(params: unknown): string | undefined {
    if (typeof params !== "object" || params === null || !("adjustmentId" in params)) {
      return undefined;
    }
    const value = (params as { adjustmentId?: unknown }).adjustmentId;
    return typeof value === "string" && routeUuid.test(value) ? value : undefined;
  }

  function idempotencyKey(header: string | string[] | undefined): string | undefined {
    const value = Array.isArray(header) ? header[0] : header;
    const trimmed = value?.trim();
    if (!trimmed || trimmed.length > 200) {
      return undefined;
    }
    return trimmed;
  }

  app.get("/reconciliation/books", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    sendResult(reply, await options.controls.reconcile(caller.appUserId));
  });

  app.get("/monitoring/signals", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const olderThan =
      typeof request.query === "object" &&
      request.query !== null &&
      "olderThan" in request.query &&
      typeof request.query.olderThan === "string"
        ? request.query.olderThan
        : "15 minutes";
    if (!olderThanPattern.test(olderThan)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.controls.signals(caller.appUserId, olderThan));
  });

  app.get("/adjustments", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    sendResult(reply, await options.controls.list(caller.appUserId));
  });

  app.post("/adjustments", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = adjustmentProposeSchema.safeParse(request.body);
    if (!key || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.controls.propose({
        actorUserId: caller.appUserId,
        mainAgentId: parsed.data.mainAgentId,
        kind: parsed.data.kind,
        amountMinor: parsed.data.amountMinor === undefined ? null : BigInt(parsed.data.amountMinor),
        currencyCode: parsed.data.currencyCode ?? null,
        remittanceId: parsed.data.remittanceId ?? null,
        reference: parsed.data.reference ?? null,
        idempotencyKey: key,
      }),
    );
  });

  app.post("/adjustments/:adjustmentId/approval", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const adjustmentId = routeId(request.params);
    if (!adjustmentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.controls.approve({ actorUserId: caller.appUserId, adjustmentId }));
  });

  app.post("/adjustments/:adjustmentId/rejection", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const adjustmentId = routeId(request.params);
    if (!adjustmentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.controls.reject({ actorUserId: caller.appUserId, adjustmentId }));
  });
}
