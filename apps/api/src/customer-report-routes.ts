import type { CustomerReportRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type CustomerReportRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  customerReport: CustomerReportRepository;
};

export function registerCustomerReportRoutes(app: FastifyInstance, options: CustomerReportRouteOptions): void {
  app.get("/platform/customer-report/summary", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const result = await options.customerReport.summary(caller.appUserId);
    if (result.status !== "ok") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/platform/customer-report", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const query = request.query as { country?: string; name?: string; mobile?: string; cursor?: string };
    const result = await options.customerReport.list(caller.appUserId, {
      country: query.country,
      name: query.name,
      mobile: query.mobile,
      cursor: query.cursor,
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid", field: result.field });
      return;
    }
    reply.code(200).send(result.value);
  });
}

async function platformAdmin(
  options: CustomerReportRouteOptions,
  request: { headers: { authorization?: string } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<Principal | undefined> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({ error: authenticated.status });
    return undefined;
  }
  if (!authenticated.principal.platformRoles.includes("PLATFORM_ADMIN")) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return authenticated.principal;
}
