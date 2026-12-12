import { createHash, randomInt } from "node:crypto";
import { commissionPlanSchema, commissionPreviewSchema, payoutOtpRequestSchema, payoutReceiverDocumentSchema, payoutRecordSchema, providerCallbackSchema, receiverDocumentIdentity, transferDraftSchema, transferQuoteRequestSchema } from "@remit/contracts";
import type { FinanceResult, Principal, TransferPricingRepository, TransferRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import {
  callbackSignatureMatches,
  type PayoutAttempt,
  type PayoutProvider,
} from "./payout-provider";
import { buildPayoutOtpMessage, createUnavailableWhatsAppSender, type WhatsAppSender } from "./whatsapp";

type TransferRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  transfers: TransferRepository;
  transferPricing?: TransferPricingRepository;
  payoutProvider: PayoutProvider;
  callbackSecret: string;
  whatsapp?: WhatsAppSender;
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

  const payoutKeyPattern = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|TRF-[0-9a-f]{12})$/i;

  function routeId(params: unknown): string | undefined {
    if (typeof params !== "object" || params === null || !("remittanceId" in params)) {
      return undefined;
    }
    const value = (params as { remittanceId?: unknown }).remittanceId;
    return typeof value === "string" && routeUuid.test(value) ? value : undefined;
  }

  function payoutMobile(value: string): string | undefined {
    const compact = value.replace(/[\s()-]/g, "");
    return /^\+[1-9]\d{1,14}$/.test(compact) ? compact : undefined;
  }

  function payoutTransferKey(params: unknown): string | undefined {
    if (typeof params !== "object" || params === null || !("remittanceId" in params)) {
      return undefined;
    }
    const value = (params as { remittanceId?: unknown }).remittanceId;
    if (typeof value !== "string") {
      return undefined;
    }
    const key = value.trim();
    return payoutKeyPattern.test(key) ? key : undefined;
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
    if (parsed.data.quoteId) {
      const membershipId = membershipHeader(request.headers["x-membership-id"]);
      if (!membershipId || !options.transferPricing) {
        reply.code(400).send({ error: "invalid_request" });
        return;
      }
      sendResult(
        reply,
        await options.transferPricing.acceptQuote({
          actorUserId: caller.appUserId,
          membershipId,
          quoteId: parsed.data.quoteId,
          senderCustomerId: parsed.data.senderCustomerId,
          receiverCustomerId: parsed.data.receiverCustomerId,
          sourceAmountMinor: parsed.data.sourceAmountMinor,
          feeMinor: parsed.data.feeMinor,
          idempotencyKey: key,
          destinationCountry: parsed.data.destinationCountry,
          destinationCity: parsed.data.destinationCity,
        }),
      );
      return;
    }
    sendResult(
      reply,
      await options.transfers.draft({
        actorUserId: caller.appUserId,
        idempotencyKey: key,
        senderCustomerId: parsed.data.senderCustomerId,
        receiverCustomerId: parsed.data.receiverCustomerId,
        sourceAmountMinor: parsed.data.sourceAmountMinor,
        feeMinor: parsed.data.feeMinor,
        destinationCountry: parsed.data.destinationCountry,
        destinationCity: parsed.data.destinationCity,
      }),
    );
  });

  app.get("/payout-places", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !options.transferPricing) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendPlan(reply, await options.transferPricing.listPayoutPlaces({ actorUserId: caller.appUserId, membershipId }));
  });

  app.post("/transfer-quotes", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !options.transferPricing) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const body = transferQuoteRequestSchema.safeParse(request.body);
    if (!membershipId || !body.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.transferPricing.quote({
      actorUserId: caller.appUserId,
      membershipId,
      toCountry: body.data.toCountry,
      principalMinor: body.data.principalMinor,
      chosenGrantId: body.data.chosenGrantId,
    });
    sendPlan(reply, result);
  });

  app.get("/commission-plans", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !options.transferPricing) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    const plans = await options.transferPricing.listPlans(caller.appUserId);
    if (plans === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send({
      plans: plans.map((plan) => ({
        id: plan.id,
        versionNumber: plan.versionNumber,
        platformPercent: bps(plan.platformBps),
        poolPercent: bps(plan.poolBps),
        sendingSubAgentPercent: bps(plan.sendingSubAgentBps),
        payingAgentPercent: bps(plan.payingAgentBps),
        status: plan.status,
        createdById: plan.createdById,
      })),
    });
  });

  app.post("/commission-plans", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = commissionPlanSchema.safeParse(request.body);
    if (!caller || !options.transferPricing || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    sendPlan(reply, await options.transferPricing.createPlan({ actorUserId: caller.appUserId, ...body.data }));
  });

  app.post("/commission-plans/:id/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    const id = typeof request.params === "object" && request.params && "id" in request.params ? String(request.params.id) : "";
    if (!caller || !options.transferPricing || !routeUuid.test(id)) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    sendPlan(reply, await options.transferPricing.publishPlan({ actorUserId: caller.appUserId, id }));
  });

  app.post("/commission-plans/preview", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = commissionPreviewSchema.safeParse(request.body);
    if (!caller || !options.transferPricing || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    sendPlan(reply, await options.transferPricing.previewShares({ actorUserId: caller.appUserId, feeMinor: body.data.feeMinor }));
  });

  app.post("/transfers/sender-limit-preview", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = request.body as { senderCustomerId?: string; sourceAmountMinor?: number } | null;
    const senderCustomerId = body?.senderCustomerId ?? "";
    const sourceAmountMinor = body?.sourceAmountMinor;
    if (!caller || !routeUuid.test(senderCustomerId) || !Number.isInteger(sourceAmountMinor) || (sourceAmountMinor ?? 0) <= 0) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    sendResult(reply, await options.transfers.previewLimit({
      actorUserId: caller.appUserId,
      senderCustomerId,
      sourceAmountMinor: sourceAmountMinor ?? 0,
    }));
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
    const confirmReview = typeof request.body === "object" && request.body !== null && "confirmReview" in request.body
      ? (request.body as { confirmReview?: boolean }).confirmReview === true
      : false;
    await keyed(request, reply, (actorUserId, remittanceId, key) =>
      options.transfers.submit({ actorUserId, remittanceId, idempotencyKey: key, confirmReview }),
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
    const transferKey = payoutTransferKey(request.params);
    if (!transferKey) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.transfers.previewPayout({ actorUserId: caller.appUserId, transferKey }));
  });

  app.post("/transfers/:remittanceId/payout-document", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const transferKey = payoutTransferKey(request.params);
    const parsed = payoutReceiverDocumentSchema.safeParse(request.body);
    const identity = parsed.success ? receiverDocumentIdentity(parsed.data) : null;
    if (!transferKey || !parsed.success || !identity || !identity.ok) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.transfers.openReceiverDocument({
        actorUserId: caller.appUserId,
        transferKey,
        documentType: parsed.data.documentType,
        issuingCountry: parsed.data.issuingCountry,
        issueDate: parsed.data.issueDate,
        expiryDate: parsed.data.expiryDate,
        fileName: parsed.data.fileName,
        contentType: parsed.data.contentType,
        byteSize: parsed.data.byteSize,
        documentNumber: parsed.data.documentNumber,
        givenName: identity.value.givenName,
        middleName: identity.value.middleName,
        familyName: identity.value.familyName,
      }),
    );
  });

  app.post("/transfers/:remittanceId/payout-otp", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const transferKey = payoutTransferKey(request.params);
    const parsed = payoutOtpRequestSchema.safeParse(request.body);
    const mobile = parsed.success ? payoutMobile(parsed.data.mobile) : undefined;
    if (!transferKey || !mobile) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const codeHash = createHash("sha256").update(code).digest("hex");
    const opened = await options.transfers.openPayoutOtp({
      actorUserId: caller.appUserId,
      transferKey,
      e164: mobile,
      codeHash,
    });
    if (opened.status !== "ok") {
      sendResult(reply, opened);
      return;
    }
    const sender = options.whatsapp ?? createUnavailableWhatsAppSender();
    const sent = await sender.send({ toE164: mobile, body: buildPayoutOtpMessage(code) });
    if (sent.status !== "SENT") {
      await options.transfers.voidPayoutOtp({ actorUserId: caller.appUserId, transferKey, codeHash });
      reply.code(409).send({ error: "payout_otp_not_sent" });
      return;
    }
    reply.code(200).send({ expiresAt: opened.value.expiresAt });
  });

  app.post("/transfers/:remittanceId/payout", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const transferKey = payoutTransferKey(request.params);
    const parsed = payoutRecordSchema.safeParse(request.body ?? {});
    if (!transferKey || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const codeHash = parsed.data.otp ? createHash("sha256").update(parsed.data.otp).digest("hex") : undefined;
    sendResult(reply, await options.transfers.performPayout({ actorUserId: caller.appUserId, transferKey, codeHash }));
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

function membershipHeader(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  return header && routeUuid.test(header) ? header : undefined;
}

function bps(value: number): string {
  const whole = Math.floor(value / 100);
  const fraction = (value % 100).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function sendPlan(
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  result: { status: string; reason?: string; value?: unknown },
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
  reply.code(400).send({ error: result.reason ?? "invalid" });
}
