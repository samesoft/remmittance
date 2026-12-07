import { journalDateRange, type Principal, type TransferJournalRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type TransferJournalRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  transferJournal: TransferJournalRepository;
};

export function registerTransferJournalRoutes(app: FastifyInstance, options: TransferJournalRouteOptions): void {
  app.get("/platform/journal", async (request, reply) => {
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (!systemUser(authenticated.principal)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const query = request.query as { from?: unknown; to?: unknown };
    const dates = journalDateRange(query.from, query.to);
    if (!dates.ok) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.transferJournal.read({
      appUserId: authenticated.principal.appUserId,
      ...(dates.from && dates.to ? { from: dates.from, to: dates.to } : {}),
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.header("Cache-Control", "no-store");
    reply.code(200).send(result.value);
  });
}

function systemUser(caller: Principal): boolean {
  return caller.platformRoles.includes("PLATFORM_ADMIN") || caller.platformRoles.includes("PLATFORM_FINANCE");
}
