import { authorizeAgentTemplateDownload, agentTemplateDefinition, type AgentTemplateKind } from "@remit/contracts";
import type { Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { renderAgentTemplate } from "./agent-template-workbook";

type AgentTemplateRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
};

const workbookType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function registerAgentTemplateRoutes(app: FastifyInstance, options: AgentTemplateRouteOptions): void {
  app.get("/platform/agent-templates/main-agents", async (request, reply) => {
    const caller = await activeCaller(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    if (authorizeAgentTemplateDownload("main-agent", caller) !== "ok") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    await sendWorkbook(reply, "main-agent");
  });

  app.get("/agent/sub-agents/template", async (request, reply) => {
    const caller = await activeCaller(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    const membershipId = headerValue(request.headers["x-membership-id"]);
    const decision = authorizeAgentTemplateDownload("sub-agent", caller, membershipId);
    if (decision === "membership_required") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (decision !== "ok") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    await sendWorkbook(reply, "sub-agent");
  });
}

async function activeCaller(
  options: AgentTemplateRouteOptions,
  authorization: string | undefined,
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
): Promise<Principal | undefined> {
  const authenticated = await options.authenticate(authorization);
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

async function sendWorkbook(
  reply: {
    header: (name: string, value: string) => unknown;
    type: (value: string) => { send: (body: Buffer) => unknown };
  },
  kind: AgentTemplateKind,
): Promise<void> {
  const definition = agentTemplateDefinition(kind);
  const workbook = await renderAgentTemplate(kind);
  reply.header("Content-Disposition", `attachment; filename="${definition.fileName}"`);
  reply.header("Cache-Control", "no-store");
  reply.type(workbookType).send(workbook);
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
