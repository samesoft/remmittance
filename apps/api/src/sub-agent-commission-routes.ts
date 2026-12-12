import {
  commissionPercentBps,
  formatCommissionPercent,
  subAgentCommissionAssignmentSchema,
  subAgentCommissionCeilingSchema,
} from "@remit/contracts";
import type { CommissionCeilingBoard, SubAgentCommission, SubAgentCommissionRepository, SubAgentCommissionResult } from "@remit/db";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Authenticated } from "./authenticate";

type SubAgentCommissionRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  subAgentCommission: SubAgentCommissionRepository;
};

const resourceId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerSubAgentCommissionRoutes(app: FastifyInstance, options: SubAgentCommissionRouteOptions): void {
  app.get("/platform/sub-agent-commission-ceilings", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    if (!caller) {
      return;
    }
    send(reply, await options.subAgentCommission.readCeilings(caller.appUserId), presentBoard);
  });

  app.put("/platform/sub-agent-commission-ceilings", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    if (!caller) {
      return;
    }
    const parsed = subAgentCommissionCeilingSchema.safeParse(request.body);
    const maxBps = parsed.success ? commissionPercentBps(parsed.data.percent) : null;
    if (!parsed.success || maxBps === null) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(
      reply,
      await options.subAgentCommission.saveCeiling(caller.appUserId, parsed.data.countryCode, maxBps),
      presentBoard,
    );
  });

  app.delete("/platform/sub-agent-commission-ceilings/:code", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    if (!caller) {
      return;
    }
    const code = (request.params as { code?: string }).code ?? "";
    if (!/^[A-Za-z]{2}$/.test(code)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    send(reply, await options.subAgentCommission.removeCeiling(caller.appUserId, code), presentBoard);
  });

  app.get("/sub-agents/:id/commission", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    const id = branchId(request.params);
    if (!caller || !id) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.subAgentCommission.readAssignment(caller.appUserId, id), presentAssignment);
  });

  app.put("/sub-agents/:id/commission", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    const id = branchId(request.params);
    const parsed = subAgentCommissionAssignmentSchema.safeParse(request.body);
    const assignedBps = parsed.success ? commissionPercentBps(parsed.data.percent) : null;
    if (!caller || !id || assignedBps === null) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.subAgentCommission.saveAssignment(caller.appUserId, id, assignedBps), presentAssignment);
  });

  app.delete("/sub-agents/:id/commission", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    const id = branchId(request.params);
    if (!caller || !id) {
      if (caller) {
        reply.code(400).send({ error: "invalid_request" });
      }
      return;
    }
    send(reply, await options.subAgentCommission.clearAssignment(caller.appUserId, id), presentAssignment);
  });
}

function presentBoard(board: CommissionCeilingBoard) {
  return {
    ceilings: board.ceilings.map((row) => ({
      countryCode: row.countryCode,
      countryName: row.countryName,
      percent: formatCommissionPercent(row.maxBps),
    })),
  };
}

function presentAssignment(row: SubAgentCommission) {
  return {
    countryCode: row.countryCode,
    countryName: row.countryName,
    ceilingPercent: row.ceilingBps === null ? null : formatCommissionPercent(row.ceilingBps),
    assignedPercent: row.assignedBps === null ? null : formatCommissionPercent(row.assignedBps),
  };
}

function send<T>(
  reply: FastifyReply,
  result: SubAgentCommissionResult<T>,
  present: (value: T) => unknown,
): void {
  if (result.status === "ok") {
    reply.code(200).send(present(result.value));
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
  if (result.status === "not_ready") {
    reply.code(400).send({
      error: "not_ready",
      message: "Sub-agent commission limits are not ready because the server has not been updated yet.",
    });
    return;
  }
  reply.code(400).send({ error: result.status === "invalid" ? (result.reason ?? "invalid_request") : "invalid_request" });
}

async function signedIn(
  options: SubAgentCommissionRouteOptions,
  request: { headers: { authorization?: string } },
  reply: FastifyReply,
) {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({ error: authenticated.status });
    return undefined;
  }
  return authenticated.principal;
}

function branchId(params: unknown): string | undefined {
  const id = typeof params === "object" && params && "id" in params ? String(params.id) : "";
  return resourceId.test(id) ? id : undefined;
}
