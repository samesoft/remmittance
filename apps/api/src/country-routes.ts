import type { CountryCatalogRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type CountryRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  countryCatalog: CountryCatalogRepository;
};

export function registerCountryRoutes(app: FastifyInstance, options: CountryRouteOptions): void {
  app.get("/countries", async (request, reply) => {
    const caller = await signedIn(options, request, reply);
    if (!caller) {
      return;
    }
    const result = await options.countryCatalog.list();
    if (result.status !== "ok") {
      reply.code(400).send({ error: "not_ready", message: "The country table is not ready because the server has not been updated yet." });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.post("/countries", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const code = typeof request.body === "object" && request.body !== null && "code" in request.body && typeof request.body.code === "string"
      ? request.body.code
      : "";
    const result = await options.countryCatalog.add(caller.appUserId, code);
    if (result.status === "ok") {
      reply.code(201).send(result.value);
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "conflict" });
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({ error: "not_ready", message: "The country table is not ready because the server has not been updated yet." });
      return;
    }
    reply.code(400).send({ error: "invalid_request" });
  });

  app.delete("/countries/:code", async (request, reply) => {
    const caller = await platformAdmin(options, request, reply);
    if (!caller) {
      return;
    }
    const code = (request.params as { code?: string }).code ?? "";
    const result = await options.countryCatalog.remove(code);
    if (result.status === "ok") {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "in_use") {
      reply.code(409).send({ error: "in_use" });
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({ error: "not_ready", message: "The country table is not ready because the server has not been updated yet." });
      return;
    }
    reply.code(400).send({ error: "invalid_request" });
  });
}

async function signedIn(
  options: CountryRouteOptions,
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
  options: CountryRouteOptions,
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
