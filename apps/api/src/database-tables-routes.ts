import { transactionResetConfirm } from "@remit/contracts";
import { isAppTableName, tablePreviewLimit, type DatabaseTablesRepository, type DatabaseTablesResult, type Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type DatabaseTablesRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  databaseTables: DatabaseTablesRepository;
};

export function registerDatabaseTablesRoutes(app: FastifyInstance, options: DatabaseTablesRouteOptions): void {
  app.get("/platform/database/tables", async (request, reply) => {
    const caller = await platformAdmin(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    const result = await options.databaseTables.list(caller.appUserId);
    if (result.status === "ok") {
      reply.header("Cache-Control", "no-store");
      reply.code(200).send({ tables: result.value });
      return;
    }
    sendFailure(reply, result);
  });

  app.get("/platform/database/tables/:name", async (request, reply) => {
    const caller = await platformAdmin(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    const name = tableName(request.params);
    if (!name) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const limit = tablePreviewLimit((request.query as { limit?: unknown }).limit);
    const result = await options.databaseTables.rows(caller.appUserId, name, limit);
    if (result.status === "ok") {
      reply.header("Cache-Control", "no-store");
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid_request", message: "This table preview could not be read." });
      return;
    }
    sendFailure(reply, result);
  });

  app.get("/platform/database/tables/:name/script", async (request, reply) => {
    const caller = await platformAdmin(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    const name = tableName(request.params);
    if (!name) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.databaseTables.script(caller.appUserId, name);
    if (result.status === "ok") {
      reply.header("Cache-Control", "no-store");
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({
        error: "not_ready",
        message: "The create table script is not ready because the server has not been updated yet.",
      });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid_request", message: "This create table script could not be read." });
      return;
    }
    sendFailure(reply, result);
  });

  app.post("/platform/database/tables/:name/truncate", async (request, reply) => {
    const caller = await platformAdmin(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    const name = tableName(request.params);
    const confirmName = confirmTableName(request.body);
    if (!name || confirmName !== name) {
      reply.code(400).send({ error: "invalid_request", message: "Type the table name to remove its rows." });
      return;
    }
    const result = await options.databaseTables.truncate(caller.appUserId, name, cascadeRequested(request.body));
    if (result.status === "ok") {
      reply.header("Cache-Control", "no-store");
      reply.code(200).send(result.value);
      return;
    }
    sendFailure(reply, result);
  });

  app.post("/platform/database/transaction-tables/reset", async (request, reply) => {
    const caller = await platformAdmin(options, request.headers.authorization, reply);
    if (!caller) {
      return;
    }
    if (!resetConfirmed(request.body)) {
      reply.code(400).send({ error: "invalid_request", message: "Confirm the transaction reset to clear those tables." });
      return;
    }
    const result = await options.databaseTables.resetTransactions(caller.appUserId);
    if (result.status === "ok") {
      reply.header("Cache-Control", "no-store");
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({
        error: "not_ready",
        message: "Transaction reset is not ready because the server has not been updated yet.",
      });
      return;
    }
    sendFailure(reply, result);
  });
}

function tableName(params: unknown): string | undefined {
  const name = typeof params === "object" && params !== null && "name" in params && typeof params.name === "string"
    ? params.name
    : "";
  return isAppTableName(name) ? name : undefined;
}

function cascadeRequested(body: unknown): boolean {
  return typeof body === "object" && body !== null && "cascade" in body && body.cascade === true;
}

function resetConfirmed(body: unknown): boolean {
  return typeof body === "object" && body !== null && "confirm" in body && body.confirm === transactionResetConfirm;
}

function confirmTableName(body: unknown): string {
  if (typeof body !== "object" || body === null || !("confirmName" in body) || typeof body.confirmName !== "string") {
    return "";
  }
  return body.confirmName;
}

function sendFailure(
  reply: { code: (status: number) => { send: (body: unknown) => void } },
  result: Exclude<DatabaseTablesResult<unknown>, { status: "ok" }>,
): void {
  if (result.status === "forbidden") {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  if (result.status === "not_found") {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  if (result.status === "blocked") {
    reply.code(409).send({
      error: "blocked",
      message: `${result.table} still references a transaction table. Nothing was cleared.`,
    });
    return;
  }
  if (result.status === "in_use") {
    reply.code(409).send({
      error: "in_use",
      message: "Other tables still reference these rows. This table was not changed.",
    });
    return;
  }
  if (result.status === "not_ready") {
    reply.code(400).send({
      error: "not_ready",
      message: "The database table list is not ready because the server has not been updated yet.",
    });
    return;
  }
  reply.code(400).send({ error: "invalid_request" });
}

async function platformAdmin(
  options: DatabaseTablesRouteOptions,
  authorization: string | undefined,
  reply: { code: (status: number) => { send: (body: unknown) => void } },
): Promise<Principal | undefined> {
  const authenticated = await options.authenticate(authorization);
  if (authenticated.status === "unauthorized") {
    reply.code(401).send({ error: "unauthorized" });
    return undefined;
  }
  if (authenticated.status !== "active" || !authenticated.principal.platformRoles.includes("PLATFORM_ADMIN")) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return authenticated.principal;
}
