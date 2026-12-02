import { feeCorridorSchema, feeGrantSchema, feePercentSchema, feePreviewSchema, feePromotionSchema } from "@remit/contracts";
import type { FeeScheduleRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type FeeRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  fees: FeeScheduleRepository;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerFeeRoutes(app: FastifyInstance, options: FeeRouteOptions): void {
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

  function send(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, result: { status: string; reason?: string; value?: unknown }): void {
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

  app.get("/fees", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    send(reply, await options.fees.catalog(caller.appUserId));
  });

  app.post("/fees/defaults", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = feePercentSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.fees.createDefault(caller.appUserId, body.data.percent));
  });

  app.post("/fees/corridors", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = feeCorridorSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.fees.createCorridor(caller.appUserId, body.data));
  });

  app.post("/fees/promotions", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = feePromotionSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.fees.createPromotion(caller.appUserId, body.data));
  });

  app.post("/fees/grants", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = feeGrantSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.fees.createGrant(caller.appUserId, body.data));
  });

  app.post("/fees/:kind/:id/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    const params = request.params as { kind?: string; id?: string };
    const kind = params.kind;
    const id = params.id ?? "";
    if (!caller) {
      return;
    }
    if ((kind !== "defaults" && kind !== "corridors" && kind !== "promotions" && kind !== "grants") || !routeUuid.test(id)) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    const mapped = kind === "defaults" ? "default" : kind === "corridors" ? "corridor" : kind === "promotions" ? "promotion" : "grant";
    send(reply, await options.fees.publish(caller.appUserId, mapped, id));
  });

  app.post("/fees/preview", async (request, reply) => {
    const caller = await principal(request, reply);
    const body = feePreviewSchema.safeParse(request.body);
    if (!caller || !body.success) {
      if (caller) {
        reply.code(400).send({ error: "invalid" });
      }
      return;
    }
    send(reply, await options.fees.preview(caller.appUserId, body.data));
  });
}
