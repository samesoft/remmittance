import { dashboardPermission, dashboardQuerySchema, dashboardResponseSchema } from "@remit/contracts";
import type { DashboardRepository, Principal } from "@remit/db";
import { decodeDashboardCursor } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type DashboardRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  dashboard: DashboardRepository;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerDashboardRoutes(app: FastifyInstance, options: DashboardRouteOptions): void {
  app.get("/dashboard", async (request, reply) => {
    const principal = await caller(options, request, reply);
    if (!principal) {
      return;
    }
    const selected = selectedDashboardMembership(principal, request.headers["x-membership-id"]);
    if (selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const permission = dashboardPermission(selected.role);
    if (!permission) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = dashboardQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.report && parsed.data.report !== permission.report) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (parsed.data.subAgentId && (permission.report !== "branch_team" || parsed.data.subAgentId !== selected.subAgentId)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const cursor = parsed.data.cursor ? decodeDashboardCursor(parsed.data.cursor) : undefined;
    if (parsed.data.cursor && !cursor) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.dashboard.read({
      appUserId: principal.appUserId,
      membershipId: selected.id,
      report: permission.report,
      limit: parsed.data.limit ?? 50,
      ...(cursor ? { cursor } : {}),
    });
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(409).send({ error: "not_configured" });
      return;
    }
    const body = dashboardResponseSchema.safeParse(result.value);
    if (!body.success) {
      reply.code(500).send({ error: "internal_error" });
      return;
    }
    reply.header("Cache-Control", "private, no-store");
    reply.header("Vary", "Origin, Authorization, x-membership-id");
    reply.code(200).send(body.data);
  });
}

async function caller(
  options: DashboardRouteOptions,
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

function selectedDashboardMembership(
  principal: Principal,
  header: string | string[] | undefined,
): Principal["memberships"][number] | "missing" | "forbidden" {
  const matches = principal.memberships.filter((membership) => dashboardPermission(membership.role));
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
