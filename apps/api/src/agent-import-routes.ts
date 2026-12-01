import { randomUUID } from "node:crypto";
import {
  agentImportMaxBytes,
  authorizeAgentTemplateDownload,
  classifyAgentImport,
  type AgentImportPreview,
  type AgentImportPreviewRow,
  type AgentTemplateKind,
} from "@remit/contracts";
import type { AgentImportRepository } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import { renderImportErrorReport } from "./agent-import-report";
import { readAgentWorkbook, workbookRisk } from "./agent-import-workbook";

type AgentImportRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  agentImports: AgentImportRepository;
};

const workbookType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function registerAgentImportRoutes(app: FastifyInstance, options: AgentImportRouteOptions): void {
  if (!app.hasContentTypeParser(workbookType)) {
    app.addContentTypeParser(workbookType, { parseAs: "buffer", bodyLimit: agentImportMaxBytes }, (_request, body, done) => {
      done(null, body);
    });
  }

  app.post("/platform/agent-imports", { bodyLimit: agentImportMaxBytes }, async (request, reply) => {
    const caller = await authorize(options, request, reply, "main-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await preview(options, request, reply, "main-agent", caller.actorUserId, null);
  });

  app.post("/platform/agent-imports/:batchId/commit", async (request, reply) => {
    const caller = await authorize(options, request, reply, "main-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await commit(options, request, reply, "main-agent", caller.actorUserId, null);
  });

  app.get("/platform/agent-imports/:batchId/error-report", async (request, reply) => {
    const caller = await authorize(options, request, reply, "main-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await report(options, request, reply, "main-agent", null);
  });

  app.post("/agent/sub-agent-imports", { bodyLimit: agentImportMaxBytes }, async (request, reply) => {
    const caller = await authorize(options, request, reply, "sub-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await preview(options, request, reply, "sub-agent", caller.actorUserId, caller.mainAgentId);
  });

  app.post("/agent/sub-agent-imports/:batchId/commit", async (request, reply) => {
    const caller = await authorize(options, request, reply, "sub-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await commit(options, request, reply, "sub-agent", caller.actorUserId, caller.mainAgentId);
  });

  app.get("/agent/sub-agent-imports/:batchId/error-report", async (request, reply) => {
    const caller = await authorize(options, request, reply, "sub-agent");
    if (!caller || caller === "stop") {
      return;
    }
    await report(options, request, reply, "sub-agent", caller.mainAgentId);
  });
}

async function preview(
  options: AgentImportRouteOptions,
  request: { headers: Record<string, string | string[] | undefined>; body: unknown },
  reply: Reply,
  kind: AgentTemplateKind,
  actorUserId: string,
  mainAgentId: string | null,
): Promise<void> {
  const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
  const fileName = headerValue(request.headers["x-file-name"]) ?? "";
  if (bytes.length > agentImportMaxBytes) {
    reply.code(400).send({ error: "This workbook is larger than 2 MB." });
    return;
  }
  const risk = workbookRisk(bytes, fileName);
  if (risk) {
    reply.code(400).send({ error: risk });
    return;
  }
  const parsed = await readAgentWorkbook(kind, bytes);
  if (!parsed.ok) {
    reply.code(400).send({ error: parsed.message });
    return;
  }
  await options.agentImports.purgeExpired();
  const codes = [...new Set(parsed.agents.map((row) => row.cells.code?.text.trim() ?? "").filter((code) => code.length > 0))];
  const context = await options.agentImports.context({ kind, mainAgentId, codes });
  if (!context) {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  if (!context.active) {
    reply.code(403).send({ error: "This main agent is not active." });
    return;
  }
  const classified = classifyAgentImport({
    kind,
    agents: parsed.agents,
    registrations: parsed.registrations,
    existingCodes: context.existingCodes,
    parentIdentifiers: context.parentIdentifiers,
    versions: context.versions,
    skipped: parsed.skipped,
  });
  const batchId = randomUUID();
  await options.agentImports.save({
    id: batchId,
    kind,
    mainAgentId,
    actorUserId,
    destinationName: context.destinationName,
    uploadBytes: bytes,
    totals: classified.totals,
    rows: classified.rows,
  });
  const body: AgentImportPreview = {
    batchId,
    destinationName: context.destinationName,
    totals: classified.totals,
    rows: classified.rows.map(publicPreview),
  };
  reply.code(200).send(body);
}

async function commit(
  options: AgentImportRouteOptions,
  request: { params: unknown },
  reply: Reply,
  kind: AgentTemplateKind,
  actorUserId: string,
  mainAgentId: string | null,
): Promise<void> {
  const batchId = routeId(request.params);
  if (!batchId) {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  await options.agentImports.purgeExpired();
  const result = await options.agentImports.commit({ batchId, actorUserId, kind, mainAgentId });
  if (result.status === "ok") {
    reply.code(200).send(result.value);
    return;
  }
  if (result.status === "inactive") {
    reply.code(403).send({ error: "This main agent is not active." });
    return;
  }
  if (result.status === "expired") {
    reply.code(409).send({ error: "This import expired. Upload the workbook again." });
    return;
  }
  reply.code(404).send({ error: "not_found" });
}

async function report(
  options: AgentImportRouteOptions,
  request: { params: unknown },
  reply: Reply,
  kind: AgentTemplateKind,
  mainAgentId: string | null,
): Promise<void> {
  const batchId = routeId(request.params);
  if (!batchId) {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  await options.agentImports.purgeExpired();
  const rows = await options.agentImports.report({ batchId, kind, mainAgentId });
  if (!rows) {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  const workbook = await renderImportErrorReport(rows);
  reply.header("Content-Disposition", 'attachment; filename="agent-import-row-errors.xlsx"');
  reply.header("Cache-Control", "no-store");
  reply.type(workbookType).send(workbook);
}

async function authorize(
  options: AgentImportRouteOptions,
  request: { headers: { authorization?: string; "x-membership-id"?: string | string[] } },
  reply: Reply,
  kind: AgentTemplateKind,
): Promise<{ actorUserId: string; mainAgentId: string | null } | "stop"> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status === "unauthorized") {
    reply.code(401).send({ error: "unauthorized" });
    return "stop";
  }
  if (authenticated.status === "forbidden") {
    reply.code(403).send({ error: "forbidden" });
    return "stop";
  }
  const membershipId = headerValue(request.headers["x-membership-id"]);
  const decision = authorizeAgentTemplateDownload(kind, authenticated.principal, membershipId);
  if (decision === "membership_required") {
    reply.code(400).send({ error: "invalid_request" });
    return "stop";
  }
  if (decision !== "ok") {
    reply.code(403).send({ error: "forbidden" });
    return "stop";
  }
  if (kind === "main-agent") {
    return { actorUserId: authenticated.principal.appUserId, mainAgentId: null };
  }
  const membership = authenticated.principal.memberships.find((item) => item.id === membershipId);
  if (!membership) {
    reply.code(403).send({ error: "forbidden" });
    return "stop";
  }
  return { actorUserId: authenticated.principal.appUserId, mainAgentId: membership.mainAgentId };
}

function publicPreview(row: { excelRow: number; sheet: AgentImportPreviewRow["sheet"]; code: string; businessName: string; status: AgentImportPreviewRow["status"]; issues: string[] }): AgentImportPreviewRow {
  return {
    excelRow: row.excelRow,
    sheet: row.sheet,
    code: row.code,
    businessName: row.businessName,
    status: row.status,
    issues: row.issues,
  };
}

type Reply = {
  code: (status: number) => { send: (body: unknown) => unknown };
  header: (name: string, value: string) => unknown;
  type: (value: string) => { send: (body: Buffer) => unknown };
};

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function routeId(params: unknown): string | undefined {
  if (!params || typeof params !== "object" || !("batchId" in params)) {
    return undefined;
  }
  const value = params.batchId;
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
}
