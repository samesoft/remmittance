import { intakeDraftSchema } from "@remit/contracts";
import type { IntakeLinkRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { buildIntakeMessage, type WhatsAppSender } from "./whatsapp";

type IntakeLinkRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  links: IntakeLinkRepository;
  whatsapp: WhatsAppSender;
  webOrigin: string;
  nodeEnv?: string;
  prepareSubmit?: (
    intakeId: string,
    body: {
      confirmNames?: boolean;
      givenNameConfirmed?: boolean;
      firstName?: string | null;
      lastName?: string | null;
      answers?: Record<string, string>;
      documentType?: "PASSPORT" | "NATIONAL_ID" | "RESIDENCE_PERMIT" | "OTHER";
      issuingCountry?: string;
      expiryDate?: string;
      documentNumber?: string;
    },
  ) => Promise<{ ok: true } | { ok: false; error: string; feedback?: string }>;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failures = new Map<string, number[]>();

export function registerIntakeLinkRoutes(app: FastifyInstance, options: IntakeLinkRouteOptions): void {
  function privateHeaders(reply: { header: (name: string, value: string) => unknown }): void {
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Content-Type-Options", "nosniff");
  }

  async function principal(
    request: { headers: { authorization?: string }; ip: string },
    reply: { code: (status: number) => { send: (body: unknown) => unknown }; header: (name: string, value: string) => unknown },
  ): Promise<Principal | undefined> {
    privateHeaders(reply);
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

  app.get("/intake-links/preview", async (request, reply) => {
    privateHeaders(reply);
    return { page: "intake" };
  });

  app.post("/intake-links/exchange", async (request, reply) => {
    privateHeaders(reply);
    if (!allow(request.ip)) {
      reply.code(429).send({ error: "too_many_requests" });
      return;
    }
    const secret = secretFrom(request.body);
    if (!secret) {
      recordFailure(request.ip);
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    const result = await options.links.exchange(secret);
    if (result.status !== "ok") {
      recordFailure(request.ip);
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    reply.code(200).send({ browserToken: result.value.browserToken, intake: result.value.intake });
  });

  app.get("/intake-links/session", async (request, reply) => {
    await publicRead(request, reply);
  });

  app.put("/intake-links/session", async (request, reply) => {
    await publicWrite(request, reply, false);
  });

  app.post("/intake-links/submission", async (request, reply) => {
    await publicWrite(request, reply, true);
  });

  app.get("/customer-intakes", async (request, reply) => {
    const caller = await principal(request, reply);
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !membershipId) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    const result = await options.links.list({ actorUserId: caller.appUserId, membershipId });
    sendOperator(reply, result);
  });

  app.post("/customer-intakes/:intakeId/whatsapp-link", async (request, reply) => {
    const caller = await principal(request, reply);
    const params = request.params as { intakeId?: string };
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !membershipId || !params.intakeId || !routeUuid.test(params.intakeId)) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    if (!httpsOrigin(options.webOrigin, options.nodeEnv)) {
      reply.code(409).send({ error: "https_origin_required" });
      return;
    }
    const issued = await options.links.issue({
      actorUserId: caller.appUserId,
      membershipId,
      intakeId: params.intakeId,
    });
    if (issued.status !== "ok") {
      sendOperator(reply, issued);
      return;
    }
    const link = `${options.webOrigin.replace(/\/$/, "")}/intake/open#${issued.value.secret}`;
    const body = buildIntakeMessage(issued.value.businessName, link);
    let status: "SENT" | "FAILED";
    try {
      status = (await options.whatsapp.send({ toE164: issued.value.toE164, body })).status;
    } catch {
      status = "FAILED";
    }
    await options.links.recordDelivery({ invitationId: issued.value.invitationId, status });
    const listed = await options.links.list({ actorUserId: caller.appUserId, membershipId });
    const row = listed.status === "ok" ? listed.value.find((item) => item.id === params.intakeId) : undefined;
    reply.code(200).send({
      intakeId: params.intakeId,
      operatorStatus: row?.operatorStatus ?? (status === "SENT" ? "SENT" : "NOT_SENT"),
      deliveryStatus: status,
    });
  });

  app.post("/customer-intakes/:intakeId/manual-link", async (request, reply) => {
    const caller = await principal(request, reply);
    const params = request.params as { intakeId?: string };
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !membershipId || !params.intakeId || !routeUuid.test(params.intakeId)) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    if (!httpsOrigin(options.webOrigin, options.nodeEnv)) {
      reply.code(409).send({ error: "https_origin_required" });
      return;
    }
    const issued = await options.links.issue({
      actorUserId: caller.appUserId,
      membershipId,
      intakeId: params.intakeId,
    });
    if (issued.status !== "ok") {
      sendOperator(reply, issued);
      return;
    }
    const link = `${options.webOrigin.replace(/\/$/, "")}/intake/open#${issued.value.secret}`;
    reply.code(200).send({ intakeId: params.intakeId, link });
  });

  app.post("/customer-intakes/:intakeId/cancellation", async (request, reply) => {
    await operatorAction(request, reply, (caller, membershipId, intakeId) =>
      options.links.cancel({ actorUserId: caller.appUserId, membershipId, intakeId }));
  });

  app.post("/customer-intakes/:intakeId/device-capture", async (request, reply) => {
    await operatorAction(request, reply, (caller, membershipId, intakeId) =>
      options.links.switchToDevice({ actorUserId: caller.appUserId, membershipId, intakeId }));
  });

  async function publicRead(
    request: { headers: Record<string, string | string[] | undefined>; ip: string },
    reply: { code: (status: number) => { send: (body: unknown) => unknown }; header: (name: string, value: string) => unknown },
  ): Promise<void> {
    privateHeaders(reply);
    const token = tokenHeader(request.headers["x-intake-token"]);
    if (!token) {
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    const result = await options.links.readPublic(token);
    if (result.status !== "ok") {
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    reply.code(200).send(result.value);
  }

  async function publicWrite(
    request: { headers: Record<string, string | string[] | undefined>; ip: string; body: unknown },
    reply: { code: (status: number) => { send: (body: unknown) => unknown }; header: (name: string, value: string) => unknown },
    submit: boolean,
  ): Promise<void> {
    privateHeaders(reply);
    if (!allow(request.ip)) {
      reply.code(429).send({ error: "too_many_requests" });
      return;
    }
    const token = tokenHeader(request.headers["x-intake-token"]);
    const body = intakeDraftSchema.safeParse(request.body ?? {});
    if (!token || !body.success) {
      recordFailure(request.ip);
      reply.code(403).send({ error: "invalid_invitation" });
      return;
    }
    if (submit && options.prepareSubmit) {
      const open = await options.links.browserIntake(token);
      if (!open) {
        recordFailure(request.ip);
        reply.code(403).send({ error: "invalid_invitation" });
        return;
      }
      const ready = await options.prepareSubmit(open.intakeId, body.data);
      if (!ready.ok) {
        reply.code(400).send({ error: ready.error, feedback: ready.feedback });
        return;
      }
    }
    const result = submit
      ? await options.links.submitPublic(token, body.data)
      : await options.links.savePublic(token, body.data);
    if (result.status === "invalid") {
      reply.code(400).send({
        error: result.reason ?? "invalid",
        ...(result.field ? { field: result.field } : {}),
      });
      return;
    }
    if (result.status !== "ok") {
      recordFailure(request.ip);
      reply.code(result.status === "conflict" ? 409 : 403).send({ error: result.status === "conflict" ? "immutable" : "invalid_invitation" });
      return;
    }
    reply.code(200).send(result.value);
  }

  async function operatorAction(
    request: { headers: { authorization?: string; "x-membership-id"?: string | string[] }; params: unknown; ip: string },
    reply: { code: (status: number) => { send: (body: unknown) => unknown }; header: (name: string, value: string) => unknown },
    run: (caller: Principal, membershipId: string, intakeId: string) => Promise<{ status: string; value?: unknown; reason?: string }>,
  ): Promise<void> {
    const caller = await principal(request, reply);
    const params = request.params as { intakeId?: string };
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!caller || !membershipId || !params.intakeId || !routeUuid.test(params.intakeId)) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    sendOperator(reply, await run(caller, membershipId, params.intakeId));
  }
}

function sendOperator(
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  result: { status: string; value?: unknown; reason?: string },
): void {
  if (result.status === "ok") {
    reply.code(200).send(result.value);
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
  reply.code(result.status === "conflict" ? 409 : 400).send({ error: result.reason ?? "invalid" });
}

function secretFrom(body: unknown): string {
  if (typeof body !== "object" || body === null || !("secret" in body)) {
    return "";
  }
  const secret = (body as { secret?: unknown }).secret;
  return typeof secret === "string" ? secret.trim() : "";
}

function tokenHeader(value: string | string[] | undefined): string {
  const header = Array.isArray(value) ? value[0] : value;
  return header?.trim() ?? "";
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

function allow(ip: string): boolean {
  const now = Date.now();
  const recent = (failures.get(ip) ?? []).filter((at) => now - at < 60_000);
  failures.set(ip, recent);
  return recent.length < 8;
}

function recordFailure(ip: string): void {
  const now = Date.now();
  const recent = (failures.get(ip) ?? []).filter((at) => now - at < 60_000);
  recent.push(now);
  failures.set(ip, recent);
}
