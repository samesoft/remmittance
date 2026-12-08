import { updateCustomerProfileSchema } from "@remit/contracts";
import type { CustomerReportRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type CustomerReportRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  customerReport: CustomerReportRepository;
};

export function registerCustomerReportRoutes(app: FastifyInstance, options: CustomerReportRouteOptions): void {
  app.get("/platform/customer-report/summary", async (request, reply) => {
    const caller = await platformReader(options, request, reply);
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
    const caller = await platformReader(options, request, reply);
    if (!caller) {
      return;
    }
    const query = request.query as { country?: string; name?: string; mobile?: string; cursor?: string; missing?: string };
    const result = await options.customerReport.list(caller.appUserId, {
      country: query.country,
      name: query.name,
      mobile: query.mobile,
      cursor: query.cursor,
      missing: query.missing,
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid", field: result.field });
      return;
    }
    if (result.status !== "ok") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/platform/customer-report/:customerId/documents", async (request, reply) => {
    const caller = await platformReader(options, request, reply);
    if (!caller) {
      return;
    }
    const customerId = (request.params as { customerId?: string }).customerId ?? "";
    if (!uuidPattern.test(customerId)) {
      reply.code(400).send({ error: "invalid", field: "customerId" });
      return;
    }
    const result = await options.customerReport.documents(caller.appUserId, customerId);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid", field: result.field });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.patch("/platform/customer-report/:customerId", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const customerId = (request.params as { customerId?: string }).customerId ?? "";
    const body = updateCustomerProfileSchema.safeParse(request.body ?? {});
    if (!uuidPattern.test(customerId) || !body.success) {
      const field = body.success ? undefined : body.error.issues[0]?.path[0];
      reply.code(400).send({ error: "invalid", ...(typeof field === "string" ? { field } : {}) });
      return;
    }
    const result = await options.customerReport.update(caller.appUserId, customerId, body.data);
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid", field: result.field });
      return;
    }
    reply.code(200).send(result.value);
  });
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function platformReader(
  options: CustomerReportRouteOptions,
  request: { headers: { authorization?: string } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<Principal | undefined> {
  const caller = await signedIn(options, request, reply);
  if (!caller) {
    return undefined;
  }
  if (!caller.platformRoles.includes("PLATFORM_ADMIN") && !caller.platformRoles.includes("PLATFORM_COMPLIANCE")) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return caller;
}

async function platformAdmin(
  options: CustomerReportRouteOptions,
  request: { headers: { authorization?: string } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<Principal | undefined> {
  const caller = await signedIn(options, request, reply);
  if (!caller) {
    return undefined;
  }
  if (!caller.platformRoles.includes("PLATFORM_ADMIN")) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return caller;
}

async function signedIn(
  options: CustomerReportRouteOptions,
  request: { headers: { authorization?: string } },
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<Principal | undefined> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({ error: authenticated.status });
    return undefined;
  }
  return authenticated.principal;
}
