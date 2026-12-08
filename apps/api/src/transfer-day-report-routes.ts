import type { Principal, TransferDayReportRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type TransferDayReportRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  transferDayReport: TransferDayReportRepository;
};

const membershipIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerTransferDayReportRoutes(app: FastifyInstance, options: TransferDayReportRouteOptions): void {
  app.get("/me/transfer-day-report", async (request, reply) => {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const header = request.headers["x-membership-id"];
    const membershipValue = Array.isArray(header) ? header[0] : header;
    if (typeof membershipValue !== "string" || !membershipIdPattern.test(membershipValue)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (!operatorMembership(authenticated.principal, membershipValue)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.transferDayReport.read({
      appUserId: authenticated.principal.appUserId,
      membershipId: membershipValue,
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.header("Cache-Control", "no-store");
    reply.code(200).send(result.value);
  });

  app.get("/me/unpaid-transfers", async (request, reply) => {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const header = request.headers["x-membership-id"];
    const membershipValue = Array.isArray(header) ? header[0] : header;
    if (typeof membershipValue !== "string" || !membershipIdPattern.test(membershipValue)) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (!operatorMembership(authenticated.principal, membershipValue)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.transferDayReport.readUnpaid({
      appUserId: authenticated.principal.appUserId,
      membershipId: membershipValue,
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.header("Cache-Control", "no-store");
    reply.code(200).send(result.value);
  });
}

function operatorMembership(caller: Principal, membershipId: string): boolean {
  return caller.memberships.some((membership) => membership.id === membershipId && membership.role === "OPERATOR");
}
