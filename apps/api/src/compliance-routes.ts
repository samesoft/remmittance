import type { ComplianceRepository, FinanceResult, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Authenticated } from "./authenticate";

type ComplianceRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  compliance: ComplianceRepository;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const decisionSchema = z
  .object({
    action: z.enum(["APPROVE", "REJECT", "REQUEST_INFORMATION"]),
    reason: z.string().trim().min(1).max(500),
    transferRevision: z.number().int().positive(),
    confirmChange: z.boolean().optional(),
  })
  .strict();

export function registerComplianceRoutes(app: FastifyInstance, options: ComplianceRouteOptions): void {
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
            : result.status === "forbidden"
              ? 403
              : 403;
    reply.code(status).send({ error: result.status === "invalid" ? "invalid_request" : result.status });
  }

  app.get("/compliance/cases", async (request, reply) => {
    const actor = await principal(request, reply);
    if (!actor) {
      return;
    }
    sendResult(reply, await options.compliance.list(actor.appUserId));
  });

  app.get("/compliance/cases/:caseId", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    sendResult(reply, await options.compliance.read(actor.appUserId, caseId));
  });

  app.post("/compliance/cases/:caseId/decision", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    const parsed = decisionSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(
      reply,
      await options.compliance.decide({
        actorUserId: actor.appUserId,
        caseId,
        action: parsed.data.action,
        reason: parsed.data.reason,
        transferRevision: parsed.data.transferRevision,
        confirmChange: parsed.data.confirmChange ?? false,
      }),
    );
  });
}
