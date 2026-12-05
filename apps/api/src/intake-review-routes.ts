import type { IntakeLinkRepository, IntakeReviewRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import type { Authenticated } from "./authenticate";
import { finalBucket, quarantineBucket, type ObjectStorage } from "./storage";
import { buildIntakeMessage, type WhatsAppSender } from "./whatsapp";

type IntakeReviewRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  review: IntakeReviewRepository;
  storage?: ObjectStorage;
  links?: IntakeLinkRepository;
  whatsapp?: WhatsAppSender;
  webOrigin?: string;
  nodeEnv?: string;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerIntakeReviewRoutes(app: FastifyInstance, options: IntakeReviewRouteOptions): void {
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
    reply.code(400).send({
      error: result.reason ?? "invalid",
      ...(result.field ? { field: result.field } : {}),
    });
  }

  app.get("/customer-intakes/:intakeId/decision", async (request, reply) => {
    const caller = await principal(request, reply);
    const intakeId = routeId(request.params);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !intakeId || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.review.decision({ actorUserId: caller.appUserId, membershipId, intakeId }));
  });

  app.post("/customer-intakes/:intakeId/approval", async (request, reply) => {
    const caller = await principal(request, reply);
    const intakeId = routeId(request.params);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const body = request.body as { resolution?: string; customerId?: string } | undefined;
    const resolution = body?.resolution === "same_person" || body?.resolution === "different_person" ? body.resolution : undefined;
    if (!caller || !intakeId || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    const result = await options.review.approve({
      actorUserId: caller.appUserId,
      membershipId,
      intakeId,
      resolution,
      customerId: typeof body?.customerId === "string" ? body.customerId : undefined,
    });
    if (result.status === "conflict" && result.reason === "possible_match") {
      const decision = await options.review.decision({ actorUserId: caller.appUserId, membershipId, intakeId });
      reply.code(409).send({
        error: "possible_match",
        possibleMatches: decision.status === "ok" ? decision.value.possibleMatches : [],
      });
      return;
    }
    if (result.status !== "ok") {
      send(reply, result);
      return;
    }
    if (options.storage) {
      for (const copy of result.value.copies) {
        const bytes = await options.storage.read(quarantineBucket, copy.objectKey);
        if (!bytes) {
          continue;
        }
        const objectKey = randomBytes(16).toString("hex");
        await options.storage.put(finalBucket, objectKey, bytes, copy.contentType);
        const attached = await options.review.attach({
          actorUserId: caller.appUserId,
          customerId: result.value.customerId,
          captureId: copy.captureId,
          objectKey,
          contentType: copy.contentType,
          byteSize: copy.byteSize,
          sha256: copy.sha256,
        });
        if (attached.status === "ok") {
          await options.storage.delete(quarantineBucket, copy.objectKey);
        }
      }
    }
    reply.code(200).send({
      intakeId: result.value.intakeId,
      customerId: result.value.customerId,
      customerReference: result.value.customerReference,
      replayed: result.value.replayed,
    });
  });

  app.post("/customer-intakes/:intakeId/correction", async (request, reply) => {
    const caller = await principal(request, reply);
    const intakeId = routeId(request.params);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const reason = typeof (request.body as { reason?: unknown } | undefined)?.reason === "string"
      ? (request.body as { reason: string }).reason
      : "";
    if (!caller || !intakeId || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    const result = await options.review.correct({ actorUserId: caller.appUserId, membershipId, intakeId, reason });
    if (result.status !== "ok") {
      send(reply, result);
      return;
    }
    if (options.links && options.whatsapp && options.webOrigin && httpsOrigin(options.webOrigin, options.nodeEnv)) {
      const issued = await options.links.issue({ actorUserId: caller.appUserId, membershipId, intakeId });
      if (issued.status === "ok") {
        const link = `${options.webOrigin.replace(/\/$/, "")}/intake/open#${issued.value.secret}`;
        let status: "SENT" | "FAILED";
        try {
          status = (await options.whatsapp.send({ toE164: issued.value.toE164, body: buildIntakeMessage(issued.value.businessName, link) })).status;
        } catch {
          status = "FAILED";
        }
        await options.links.recordDelivery({ invitationId: issued.value.invitationId, status });
        await options.review.restoreCorrection(intakeId);
      }
    }
    reply.code(200).send({ intakeId, operatorStatus: "CORRECTION_REQUESTED" });
  });

  app.post("/customer-intakes/:intakeId/rejection", async (request, reply) => {
    const caller = await principal(request, reply);
    const intakeId = routeId(request.params);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const reason = typeof (request.body as { reason?: unknown } | undefined)?.reason === "string"
      ? (request.body as { reason: string }).reason
      : "";
    if (!caller || !intakeId || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.review.reject({ actorUserId: caller.appUserId, membershipId, intakeId, reason }));
  });

  app.post("/customer-intakes/retention", async (request, reply) => {
    const caller = await principal(request, reply);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    const result = await options.review.purge({ actorUserId: caller.appUserId, membershipId });
    if (result.status !== "ok") {
      send(reply, result);
      return;
    }
    if (options.storage) {
      for (const objectKey of result.value.objectKeys) {
        await options.storage.delete(quarantineBucket, objectKey);
      }
    }
    reply.code(200).send({ deleted: result.value.objectKeys.length });
  });
}

function routeId(params: unknown): string | undefined {
  const intakeId = (params as { intakeId?: string }).intakeId;
  return intakeId && routeUuid.test(intakeId) ? intakeId : undefined;
}

function membershipHeader(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  return header && routeUuid.test(header) ? header : undefined;
}

function httpsOrigin(origin: string, nodeEnv: string | undefined): boolean {
  if (nodeEnv === "production") {
    return origin.startsWith("https://");
  }
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || origin.startsWith("https://");
}
