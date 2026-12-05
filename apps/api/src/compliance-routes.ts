import { complianceCaseCsv, type ComplianceRepository, type FinanceResult, type Principal } from "@remit/db";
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

const assignmentSchema = z.object({ membershipId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i) }).strict();
const informationSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

const reportQuerySchema = z
  .object({
    receivedFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    receivedTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    status: z.enum(["OPEN", "INFORMATION_REQUESTED", "APPROVED", "REJECTED"]).optional(),
    corridor: z.string().trim().min(1).max(12).optional(),
    branchId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).optional(),
    officerMembershipId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).optional(),
    trigger: z.enum(["SINGLE", "MONTHLY"]).optional(),
    reference: z.string().trim().min(1).max(40).optional(),
    sort: z.enum(["receivedAt", "amount", "status", "reference", "elapsed"]).optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(100000).optional(),
  })
  .strict();

function reportQuery(query: unknown): z.infer<typeof reportQuerySchema> | undefined {
  const source = typeof query === "object" && query !== null ? query : {};
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" && value.trim().length > 0) {
      cleaned[key] = value.trim();
    } else if (typeof value === "number") {
      cleaned[key] = value;
    }
  }
  const parsed = reportQuerySchema.safeParse(cleaned);
  return parsed.success ? parsed.data : undefined;
}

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

  app.get("/compliance/case-report/options", async (request, reply) => {
    const actor = await principal(request, reply);
    if (!actor) {
      return;
    }
    sendResult(reply, await options.compliance.reportOptions(actor.appUserId));
  });

  app.get("/compliance/case-report/export", async (request, reply) => {
    const actor = await principal(request, reply);
    if (!actor) {
      return;
    }
    const query = reportQuery(request.query);
    if (!query) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.compliance.exportReport(actor.appUserId, query);
    if (result.status !== "ok") {
      sendResult(reply, result);
      return;
    }
    reply
      .header("content-disposition", 'attachment; filename="compliance-case-report.csv"')
      .header("cache-control", "no-store")
      .type("text/csv; charset=utf-8")
      .send(complianceCaseCsv(result.value.rows));
  });

  app.get("/compliance/case-report", async (request, reply) => {
    const actor = await principal(request, reply);
    if (!actor) {
      return;
    }
    const query = reportQuery(request.query);
    if (!query) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.compliance.report(actor.appUserId, query));
  });

  app.get("/compliance/case-report/:caseId", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    sendResult(reply, await options.compliance.reportDetail(actor.appUserId, caseId));
  });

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

  app.post("/compliance/cases/:caseId/assignment", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    const parsed = assignmentSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.compliance.assign({
      actorUserId: actor.appUserId,
      caseId,
      membershipId: parsed.data.membershipId,
    }));
  });

  app.post("/compliance/cases/:caseId/review", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    sendResult(reply, await options.compliance.startReview({ actorUserId: actor.appUserId, caseId }));
  });

  app.post("/compliance/cases/:caseId/information", async (request, reply) => {
    const actor = await principal(request, reply);
    const caseId = (request.params as { caseId?: string }).caseId ?? "";
    if (!actor || !routeUuid.test(caseId)) {
      if (actor) {
        reply.code(404).send({ error: "not_found" });
      }
      return;
    }
    const parsed = informationSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendResult(reply, await options.compliance.receiveInformation({
      actorUserId: actor.appUserId,
      caseId,
      reason: parsed.data.reason,
    }));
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
