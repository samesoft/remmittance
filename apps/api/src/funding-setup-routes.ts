import type { FundingSetupRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type FundingSetupRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  funding: FundingSetupRepository;
};

const routeUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerFundingSetupRoutes(app: FastifyInstance, options: FundingSetupRouteOptions): void {
  async function caller(
    request: { headers: { authorization?: string } },
    reply: Reply,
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

  app.get("/main-agents/:mainAgentId/funding", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    if (!platformReader(principal)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = routeId(request.params, "mainAgentId");
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const funding = await options.funding.readMain(mainAgentId);
    if (!funding) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(funding);
  });

  app.get("/sub-agents/:subAgentId/funding", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const subAgentId = routeId(request.params, "subAgentId");
    const selected = selectedMembership(
      principal,
      request.headers["x-membership-id"],
      ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"],
    );
    if (!subAgentId || selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const funding = await options.funding.readBranch(selected.mainAgentId, subAgentId);
    if (!funding) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(funding);
  });

  app.get("/memberships/:membershipId/funding", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const membershipId = routeId(request.params, "membershipId");
    const selected = selectedMembership(
      principal,
      request.headers["x-membership-id"],
      ["BRANCH_ADMIN", "SUB_AGENT_ADMIN"],
    );
    if (!membershipId || selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const funding = await options.funding.readOperator(
      selected.mainAgentId,
      selected.subAgentId,
      membershipId,
    );
    if (!funding) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(funding);
  });
}

function platformReader(principal: Principal): boolean {
  return (
    principal.platformRoles.includes("PLATFORM_ADMIN") ||
    principal.platformRoles.includes("PLATFORM_FINANCE")
  );
}

function selectedMembership(
  principal: Principal,
  header: string | string[] | undefined,
  roles: string[],
): Principal["memberships"][number] | "missing" | "forbidden" {
  const matches = principal.memberships.filter((membership) => roles.includes(membership.role));
  const value = Array.isArray(header) ? header[0] : header;
  if (value) {
    if (!routeUuid.test(value)) {
      return "missing";
    }
    return matches.find((membership) => membership.id === value) ?? "forbidden";
  }
  if (matches.length === 1) {
    return matches[0] ?? "forbidden";
  }
  return matches.length === 0 ? "forbidden" : "missing";
}

function routeId(params: unknown, key: string): string | undefined {
  if (typeof params !== "object" || params === null || !(key in params)) {
    return undefined;
  }
  const value = (params as Record<string, unknown>)[key];
  return typeof value === "string" && routeUuid.test(value) ? value : undefined;
}

type Reply = { code: (status: number) => { send: (body: unknown) => unknown } };
