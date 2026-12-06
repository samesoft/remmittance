import { receiptIssuerDraftSchema, receiptTypeQuerySchema } from "@remit/contracts";
import type { Principal, ReceiptIssuerRepository, ReceiptIssuerResult } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { receiptPdf } from "./receipt-pdf";

type ReceiptIssuerRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  receiptIssuers: ReceiptIssuerRepository;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerReceiptIssuerRoutes(app: FastifyInstance, options: ReceiptIssuerRouteOptions): void {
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

  function send(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: ReceiptIssuerResult<unknown>,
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
      reply.code(409).send({ error: result.reason });
      return;
    }
    reply.code(400).send({ error: result.status === "invalid" ? result.reason : "invalid_request" });
  }

  function idFrom(params: unknown, key: string): string | undefined {
    if (typeof params !== "object" || params === null || !(key in params)) {
      return undefined;
    }
    const value = (params as Record<string, unknown>)[key];
    return typeof value === "string" && routeUuid.test(value) ? value : undefined;
  }

  app.get("/receipt-issuer-outlets", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    send(reply, await options.receiptIssuers.outlets(caller.appUserId));
  });

  app.get("/receipt-issuers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const query = typeof request.query === "object" && request.query !== null ? request.query as { outletId?: unknown; default?: unknown } : {};
    if (query.default === "true") {
      send(reply, await options.receiptIssuers.list(caller.appUserId, null));
      return;
    }
    if (typeof query.outletId !== "string" || !routeUuid.test(query.outletId)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.receiptIssuers.list(caller.appUserId, query.outletId));
  });

  app.post("/receipt-issuers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = receiptIssuerDraftSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.receiptIssuers.draft({ actorUserId: caller.appUserId, ...parsed.data }));
  });

  app.post("/receipt-issuers/:versionId/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const versionId = idFrom(request.params, "versionId");
    if (!versionId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.receiptIssuers.publish(caller.appUserId, versionId));
  });

  app.get("/receipt-issuers/:versionId/preview", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const versionId = idFrom(request.params, "versionId");
    if (!versionId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.receiptIssuers.preview(caller.appUserId, versionId));
  });

  async function issued(
    request: { headers: { authorization?: string }; params: unknown; query: unknown },
    reply: {
      code: (status: number) => { send: (body: unknown) => unknown };
      header: (name: string, value: string) => unknown;
      type: (value: string) => unknown;
    },
    asPdf: boolean,
  ): Promise<void> {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const remittanceId = idFrom(request.params, "remittanceId");
    const parsed = receiptTypeQuerySchema.safeParse(request.query);
    if (!remittanceId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.receiptIssuers.readIssued({
      actorUserId: caller.appUserId,
      remittanceId,
      receiptType: parsed.data.type,
    });
    if (result.status !== "ok") {
      send(reply, result);
      return;
    }
    reply.header("Cache-Control", "no-store");
    if (!asPdf) {
      reply.code(200).send(result.value);
      return;
    }
    const pdf = receiptPdf(result.value.lines);
    reply.header("Content-Disposition", 'attachment; filename="issued-receipt.pdf"');
    reply.type("application/pdf");
    reply.code(200).send(pdf);
  }

  app.get("/transfers/:remittanceId/issued-receipt", async (request, reply) => {
    await issued(request, reply, false);
  });

  app.get("/transfers/:remittanceId/issued-receipt.pdf", async (request, reply) => {
    await issued(request, reply, true);
  });
}
