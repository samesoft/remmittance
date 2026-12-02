import {
  fakeDecisionSchema,
  mobileChangeSchema,
  servedCustomerQuerySchema,
  servedReceiverPageSchema,
  servedReceiverQuerySchema,
  transferQuerySchema,
  verificationSessionSchema,
} from "@remit/contracts";
import type { CustomerRepository, Principal, TransferPage } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

const sessionId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CustomerRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  customers: CustomerRepository;
  fakeVerifierEnabled: boolean;
};

export function registerCustomerRoutes(app: FastifyInstance, options: CustomerRouteOptions): void {
  async function callerOf(request: { headers: { authorization?: string } }, reply: Reply): Promise<Principal | undefined> {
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

  app.post("/customer-verification-sessions", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const parsed = verificationSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.customerId || rejectsOperator(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.customers.startVerification({
        ...scope,
        purpose: parsed.data.purpose,
        e164: parsed.data.e164,
        givenName: parsed.data.givenName,
        familyName: parsed.data.familyName,
      }),
      201,
    );
  });

  app.post("/customer-verification-sessions/:sessionId/abandon", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const sessionIdValue = routeId(request.params, "sessionId");
    const scope = operatorScope(caller, undefined);
    if (!sessionIdValue || !scope) {
      reply.code(sessionIdValue ? 403 : 400).send({ error: sessionIdValue ? "forbidden" : "invalid_request" });
      return;
    }
    const result = await options.customers.abandonVerification({
      sessionId: sessionIdValue,
      membershipId: scope.membershipId,
    });
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    sendWrite(reply, result, 200);
  });

  app.post("/customer-verification-sessions/:sessionId/fake-decision", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    if (!options.fakeVerifierEnabled) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const sessionIdValue = routeId(request.params, "sessionId");
    const parsed = fakeDecisionSchema.safeParse(request.body);
    if (!sessionIdValue || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsOperator(caller, parsed.data) || (parsed.data.e164 && parsed.data.decision === "reuse")) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.customers.approveWithFakeVerifier({
        sessionId: sessionIdValue,
        membershipId: scope.membershipId,
        decision: parsed.data.decision,
        customerReference: parsed.data.customerReference,
      }),
      200,
    );
  });

  app.post("/customers/:customerId/mobile-numbers", async (request, reply) => {
    await mobile(request, reply, options, async (scope, customerId, body) => {
      if (!body.e164) {
        return { status: "invalid" };
      }
      return options.customers.addMobile({
        ...scope,
        customerId,
        e164: body.e164,
        asActive: body.asActive === true,
      });
    });
  });

  app.post("/customers/:customerId/mobile-numbers/:assignmentId/verification", async (request, reply) => {
    const assignmentId = routeId(request.params, "assignmentId");
    await mobile(request, reply, options, async (scope, customerId) => {
      if (!assignmentId) {
        return { status: "invalid" as const };
      }
      return options.customers.verifyMobile({ ...scope, customerId, assignmentId });
    });
  });

  app.post("/customers/:customerId/mobile-numbers/:assignmentId/active", async (request, reply) => {
    const assignmentId = routeId(request.params, "assignmentId");
    await mobile(request, reply, options, async (scope, customerId) => {
      if (!assignmentId) {
        return { status: "invalid" as const };
      }
      return options.customers.switchActiveContact({ ...scope, customerId, assignmentId });
    });
  });

  app.post("/customers/:customerId/mobile-numbers/:assignmentId/end", async (request, reply) => {
    const assignmentId = routeId(request.params, "assignmentId");
    await mobile(request, reply, options, async (scope, customerId) => {
      if (!assignmentId) {
        return { status: "invalid" as const };
      }
      return options.customers.endOwnership({ ...scope, customerId, assignmentId });
    });
  });

  app.post("/customers/:customerId/mobile-numbers/reassign", async (request, reply) => {
    await mobile(request, reply, options, async (scope, customerId, body) => {
      if (!body.e164) {
        return { status: "invalid" };
      }
      return options.customers.reassignNumber({
        ...scope,
        customerId,
        e164: body.e164,
        asActive: body.asActive === true,
      });
    });
  });

  app.get("/served-customers", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const parsed = servedCustomerQuerySchema.safeParse(request.query);
    if (!parsed.success || parsed.data.customerId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsOperator(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.customers.lookupServedCustomer({
      ...scope,
      e164: parsed.data.e164,
      customerReference: parsed.data.customerReference,
    });
    if (result.status !== "ok") {
      const status = result.status === "not_found" ? 404 : result.status === "invalid" ? 400 : 403;
      reply.code(status).send({
        error: result.status === "not_found" ? "not_found" : result.status === "invalid" ? "invalid_request" : "forbidden",
      });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/served-customers/:customerId/receivers", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const parsed = servedReceiverQuerySchema.safeParse(request.query);
    if (!customerId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsOperator(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.customers.listSenderReceivers({
      ...scope,
      customerId,
      search: parsed.data.q,
      limit: parsed.data.limit ?? 8,
      cursor: parsed.data.cursor,
    });
    if (result.status !== "ok") {
      const status = result.status === "not_found" ? 404 : result.status === "invalid" ? 400 : 403;
      reply.code(status).send({
        error: result.status === "not_found" ? "not_found" : result.status === "invalid" ? "invalid_request" : "forbidden",
      });
      return;
    }
    const body = servedReceiverPageSchema.safeParse(result.value);
    if (!body.success) {
      reply.code(500).send({ error: "invalid_response" });
      return;
    }
    reply.header("cache-control", "private, no-store");
    reply.code(200).send(body.data);
  });

  app.get("/customers/:customerId", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const parsed = transferQuerySchema.safeParse(request.query);
    if (!customerId || !parsed.success || parsed.data.customerId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsOperator(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.customers.getCustomerProfile({ ...scope, customerId });
    if (result.status !== "ok") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/customers/:customerId/transfers", async (request, reply) => {
    const caller = await callerOf(request, reply);
    if (!caller) {
      return;
    }
    const customerId = routeId(request.params, "customerId");
    const parsed = transferQuerySchema.safeParse(request.query);
    if (!customerId || !parsed.success || parsed.data.customerId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsOperator(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const scope = operatorScope(caller, parsed.data.membershipId);
    if (!scope) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.customers.listVisibleTransfers({
      ...scope,
      customerId,
      search: parsed.data.q,
      limit: parsed.data.limit ?? 20,
      cursor: parsed.data.cursor,
      exportAll: parsed.data.format === "csv",
    });
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (parsed.data.format === "csv") {
      reply.header("content-type", "text/csv; charset=utf-8");
      reply.code(200).send(toCsv(result.value));
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/customers/:customerId/transfers/:remittanceId", async (request, reply) => {
    await receipt(request, reply, options, routeId(request.params, "customerId"));
  });

  app.get("/transfers/:remittanceId", async (request, reply) => {
    await receipt(request, reply, options, undefined);
  });
}

type Reply = {
  code: (status: number) => { send: (body: unknown) => unknown };
  header: (name: string, value: string) => unknown;
};

async function receipt(
  request: { headers: { authorization?: string }; params: unknown; query: unknown },
  reply: Reply,
  options: CustomerRouteOptions,
  customerId: string | undefined,
): Promise<void> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({
      error: authenticated.status === "unauthorized" ? "unauthorized" : "forbidden",
    });
    return;
  }
  const remittanceId = routeId(request.params, "remittanceId");
  const parsed = transferQuerySchema.safeParse(request.query);
  if (!remittanceId || !parsed.success || parsed.data.customerId) {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  if (rejectsOperator(authenticated.principal, parsed.data)) {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  const scope = operatorScope(authenticated.principal, parsed.data.membershipId);
  if (!scope) {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  const result = await options.customers.getVisibleTransfer({
    ...scope,
    remittanceId,
    customerId,
  });
  if (result.status !== "ok") {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  reply.code(200).send(result.value);
}

async function mobile(
  request: { headers: { authorization?: string }; params: unknown; body: unknown },
  reply: Reply,
  options: CustomerRouteOptions,
  run: (
    scope: NonNullable<ReturnType<typeof operatorScope>>,
    customerId: string,
    body: { e164?: string; asActive?: boolean },
  ) => Promise<{ status: string; value?: unknown }>,
): Promise<void> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({
      error: authenticated.status === "unauthorized" ? "unauthorized" : "forbidden",
    });
    return;
  }
  const customerId = routeId(request.params, "customerId");
  const parsed = mobileChangeSchema.safeParse(request.body ?? {});
  if (!customerId || !parsed.success || parsed.data.assignedAt || parsed.data.customerId) {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  if (rejectsOperator(authenticated.principal, parsed.data)) {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  const scope = operatorScope(authenticated.principal, parsed.data.membershipId);
  if (!scope) {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  sendWrite(reply, await run(scope, customerId, parsed.data), 200);
}

function operatorScope(caller: Principal, membershipId: string | undefined) {
  const operators = caller.memberships.filter((membership) => membership.role === "OPERATOR");
  const membership = membershipId
    ? operators.find((candidate) => candidate.id === membershipId)
    : operators.length === 1
      ? operators[0]
      : undefined;
  if (!membership) {
    return undefined;
  }
  return {
    membershipId: membership.id,
    mainAgentId: membership.mainAgentId,
    subAgentId: membership.subAgentId,
    actorUserId: caller.appUserId,
  };
}

function rejectsOperator(
  caller: Principal,
  input: { operatorId?: string; membershipId?: string },
): boolean {
  if (input.operatorId && input.operatorId !== caller.appUserId) {
    return true;
  }
  if (
    input.membershipId &&
    !caller.memberships.some(
      (membership) => membership.id === input.membershipId && membership.role === "OPERATOR",
    )
  ) {
    return true;
  }
  return false;
}

function routeId(params: unknown, key: string): string | undefined {
  if (typeof params !== "object" || params === null || !(key in params)) {
    return undefined;
  }
  const value = (params as Record<string, unknown>)[key];
  return typeof value === "string" && sessionId.test(value) ? value : undefined;
}

function sendWrite(
  reply: Reply,
  result: { status: string; value?: unknown },
  successCode: number,
): void {
  if (result.status === "ok") {
    reply.code(successCode).send(result.value);
    return;
  }
  const status = result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : result.status === "invalid" ? 400 : 403;
  const error =
    result.status === "not_found"
      ? "not_found"
      : result.status === "conflict"
        ? "conflict"
        : result.status === "invalid"
          ? "invalid_request"
          : "forbidden";
  reply.code(status).send({ error });
}

function toCsv(page: TransferPage): string {
  const lines = ["transfer_reference,source_amount_minor,currency_code,status,customer_role"];
  for (const transfer of page.transfers) {
    lines.push(
      [
        transfer.transferReference,
        String(transfer.sourceAmountMinor),
        transfer.currencyCode,
        transfer.notice ?? transfer.status,
        transfer.customerRole,
      ].join(","),
    );
  }
  return lines.join("\n");
}
