import type { CityCatalogRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type CityRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  cityCatalog: CityCatalogRepository;
};

const notReady = "The city table is not ready because the server has not been updated yet.";

export function registerCityRoutes(app: FastifyInstance, options: CityRouteOptions): void {
  app.get("/cities", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    if (!caller) {
      return;
    }
    const country = (request.query as { country?: string }).country;
    const result = await options.cityCatalog.list(country);
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({ error: "not_ready", message: notReady });
      return;
    }
    reply.code(400).send({ error: "invalid_request" });
  });

  app.post("/cities", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const body = request.body;
    const countryCode = field(body, "countryCode");
    const name = field(body, "name");
    const timezone = field(body, "timezone");
    const result = await options.cityCatalog.add(caller.appUserId, countryCode, name, timezone);
    if (result.status === "ok") {
      reply.code(201).send(result.value);
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "conflict" });
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({ error: "not_ready", message: notReady });
      return;
    }
    reply.code(400).send({ error: "invalid_request" });
  });

  app.delete("/cities/:id", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const id = (request.params as { id?: string }).id ?? "";
    const result = await options.cityCatalog.remove(id);
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({ error: "not_ready", message: notReady });
      return;
    }
    reply.code(400).send({ error: "invalid_request" });
  });
}

function field(body: unknown, key: string): string {
  if (typeof body !== "object" || body === null || !(key in body)) {
    return "";
  }
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

async function signedIn(
  options: CityRouteOptions,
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

async function platformAdmin(
  options: CityRouteOptions,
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
