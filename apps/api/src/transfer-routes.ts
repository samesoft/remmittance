import { providerCallbackSchema, transferDraftSchema } from "@remit/contracts";
import type { FinanceResult, Principal, TransferRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import {
  callbackSignatureMatches,
  type PayoutAttempt,
  type PayoutProvider,
} from "./payout-provider";

type TransferRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  transfers: TransferRepository;
  payoutProvider: PayoutProvider;
  callbackSecret: string;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerTransferRoutes(app: FastifyInstance, options: TransferRouteOptions): void {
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
      result.reason ??
      (result.status === "inactive"
        ? "inactive"
        : result.status === "not_found"
          ? "not_found"
          : result.status === "conflict"
            ? "conflict"
            : result.status === "invalid"
              ? "invalid_request"
              : "forbidden");
    reply.code(status).send({ error });
  }

  function routeId(params: unknown): string | undefined {
    if (typeof params !== "object" || params === null || !("remittanceId" in params)) {
      return undefined;
    }
    const value = (params as { remittanceId?: unknown }).remittanceId;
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

  app.post("/transfers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = transferDraftSchema.safeParse(request.body);
    if (!key || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.transfers.draft({
        actorUserId: caller.appUserId,
        idempotencyKey: key,
        ...parsed.data,
      }),
    );
  });

  app.get("/transfers/:remittanceId/draft", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.readDraft({ actorUserId: caller.appUserId, remittanceId }));
  });

  app.post("/transfers/:remittanceId/review", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.review({ actorUserId: caller.appUserId, remittanceId }));
  });

  async function keyed(
    request: { headers: { authorization?: string; "idempotency-key"?: string | string[] }; params: unknown },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    run: (actorUserId: string, remittanceId: string, idempotencyKey: string) => Promise<FinanceResult<unknown>>,
  ): Promise<void> {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    const key = idempotencyKey(request.headers["idempotency-key"]);
    if (!remittanceId || !key) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await run(caller.appUserId, remittanceId, key));
  }

  app.post("/transfers/:remittanceId/commit", async (request, reply) => {
    await keyed(request, reply, (actorUserId, remittanceId, key) =>
      options.transfers.commit({ actorUserId, remittanceId, idempotencyKey: key }),
    );
  });

  app.post("/transfers/:remittanceId/cancellation", async (request, reply) => {
    await keyed(request, reply, (actorUserId, remittanceId, key) =>
      options.transfers.cancel({ actorUserId, remittanceId, idempotencyKey: key }),
    );
  });

  app.get("/transfers/:remittanceId/sender-limit-evaluation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.readLimitEvaluation({
      actorUserId: caller.appUserId,
      remittanceId,
    }));
  });

  app.post("/transfers/:remittanceId/submission", async (request, reply) => {
    await keyed(request, reply, (actorUserId, remittanceId, key) =>
      options.transfers.submit({ actorUserId, remittanceId, idempotencyKey: key }),
    );
  });

  app.post("/transfers/:remittanceId/dispatch", { logLevel: "silent" }, async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const claimed = await options.transfers.claim({ actorUserId: caller.appUserId, remittanceId });
    if (claimed.status !== "ok") {
      sendResult(reply, claimed);
      return;
    }
    const payload = claimed.value;
    if (payload.claimed !== true) {
      reply.code(200).send(payload);
      return;
    }
    let outcome: PayoutAttempt;
    try {
      outcome = await options.payoutProvider.submit({
        idempotencyKey: String(payload.idempotencyKey),
        amountMinor: String(payload.amountMinor),
        currency: String(payload.currency),
      });
    } catch {
      outcome = "unknown";
    }
    sendResult(
      reply,
      await options.transfers.recordAttempt({
        actorUserId: caller.appUserId,
        remittanceId,
        outcome,
      }),
    );
  });

  app.get("/transfers/:remittanceId/payout", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.previewPayout({ actorUserId: caller.appUserId, remittanceId }));
  });

  app.post("/transfers/:remittanceId/payout", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = routeId(request.params);
    if (!remittanceId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.performPayout({ actorUserId: caller.appUserId, remittanceId }));
  });

  app.get("/reconciliation/transfers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    sendResult(reply, await options.transfers.reconciliation({ actorUserId: caller.appUserId }));
  });

  app.post("/provider-callbacks/fake-payout", { logLevel: "silent" }, async (request, reply) => {
    const parsed = providerCallbackSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const signature = request.headers["x-provider-signature"];
    const provided = Array.isArray(signature) ? signature[0] : signature;
    if (!provided || !callbackSignatureMatches(options.callbackSecret, parsed.data, provided)) {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    sendResult(
      reply,
      await options.transfers.applyCallback({
        idempotencyKey: parsed.data.idempotencyKey,
        eventId: parsed.data.eventId,
        outcome: parsed.data.outcome,
        amountMinor: parsed.data.amountMinor,
      }),
    );
  });
}
