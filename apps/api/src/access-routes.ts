import {
  branchListSchema,
  createBranchSchema,
  handledTransfersResponseSchema,
  mainAgentListSchema,
  moneyAmountSchema,
  operatorListSchema,
  changeOwnPasswordSchema,
  principalResponseSchema,
  updateOwnSignInSchema,
  provisionMainAgentSchema,
  seatMainAdminSchema,
  sessionQuerySchema,
  staffGrantSchema,
} from "@remit/contracts";
import type { AuthorizationRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type AccessRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  authorization: AuthorizationRepository;
};

export function registerAccessRoutes(app: FastifyInstance, options: AccessRouteOptions): void {
  async function principal(request: { headers: { authorization?: string } }, reply: { code: (status: number) => { send: (body: unknown) => unknown } }): Promise<Principal | undefined> {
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

  function sendWrite(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: { status: string; value?: unknown; reason?: string },
    successCode: number,
  ): void {
    if (result.status === "ok") {
      reply.code(successCode).send(result.value);
      return;
    }
    const status =
      result.status === "not_found"
        ? 404
        : result.status === "conflict"
          ? 409
          : result.status === "invalid"
            ? 400
            : 403;
    const error =
      result.reason === "over_allocation"
        ? "over_allocation"
        : result.status === "inactive"
          ? "inactive"
          : result.status === "not_found"
            ? "not_found"
            : result.status === "conflict"
              ? "conflict"
              : result.status === "invalid"
                ? "invalid_request"
                : "forbidden";
    reply.code(status).send({ error });
  }

  app.post("/main-agents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!canManageMainAgents(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const parsed = provisionMainAgentSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.authorization.provisionMainAgent(parsed.data), 201);
  });

  app.post("/main-agents/:mainAgentId/deactivation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!canManageMainAgents(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = routeId(request.params, "mainAgentId");
    if (!mainAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(reply, await options.authorization.deactivateMainAgent(mainAgentId), 200);
  });

  app.get("/main-agents", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!canManageMainAgents(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgents = await options.authorization.listMainAgents();
    reply.code(200).send(mainAgentListSchema.parse({ mainAgents }));
  });

  app.post("/main-agents/:mainAgentId/main-administrators", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!canManageMainAgents(caller)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = routeId(request.params, "mainAgentId");
    const parsed = seatMainAdminSchema.safeParse(request.body);
    if (!mainAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.seatMainAdmin({
        mainAgentId,
        authUserId: parsed.data.authUserId,
        displayName: parsed.data.displayName,
        branchCode: parsed.data.branchCode,
        branchName: parsed.data.branchName,
      }),
      201,
    );
  });

  app.get("/branches", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const mainAgentIds = [
      ...new Set(
        caller.memberships
          .filter((membership) => membership.role === "MAIN_ADMIN")
          .map((membership) => membership.mainAgentId),
      ),
    ];
    if (mainAgentIds.length === 0) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const branches = await options.authorization.listBranches(mainAgentIds);
    reply.code(200).send(branchListSchema.parse({ branches }));
  });

  app.get("/branches/:subAgentId/operators", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const subAgentId = routeId(request.params, "subAgentId");
    if (!subAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const branch = branchAdminScope(caller, subAgentId);
    if (!branch) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const operators = await options.authorization.listOperators(branch.mainAgentId, branch.subAgentId);
    reply.code(200).send(operatorListSchema.parse({ operators }));
  });

  app.put("/main-agents/:mainAgentId/funding-facility", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (!caller.platformRoles.includes("PLATFORM_FINANCE")) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = routeId(request.params, "mainAgentId");
    const parsed = moneyAmountSchema.safeParse(request.body);
    if (!mainAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.mainAgentId && parsed.data.mainAgentId !== mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (rejectsImpersonation(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.setApprovedCredit({
        actorUserId: caller.appUserId,
        mainAgentId,
        amountMinor: BigInt(parsed.data.amountMinor),
        currencyCode: parsed.data.currencyCode,
      }),
      200,
    );
  });

  app.put("/sub-agents/:subAgentId/limit", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (
      !caller.memberships.some(
        (membership) => membership.role === "MAIN_ADMIN" || membership.role === "MAIN_AGENT_ADMIN",
      )
    ) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const subAgentId = routeId(request.params, "subAgentId");
    const parsed = moneyAmountSchema.safeParse(request.body);
    if (!subAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (rejectsImpersonation(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.setBranchCap({
        actorUserId: caller.appUserId,
        subAgentId,
        amountMinor: BigInt(parsed.data.amountMinor),
        currencyCode: parsed.data.currencyCode,
      }),
      200,
    );
  });

  app.put("/memberships/:membershipId/operator-limit", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (
      !caller.memberships.some(
        (membership) => membership.role === "BRANCH_ADMIN" || membership.role === "SUB_AGENT_ADMIN",
      )
    ) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const membershipId = routeId(request.params, "membershipId");
    const parsed = moneyAmountSchema.safeParse(request.body);
    if (!membershipId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.membershipId && parsed.data.membershipId !== membershipId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (parsed.data.operatorId && parsed.data.operatorId !== caller.appUserId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.setOperatorCap({
        actorUserId: caller.appUserId,
        membershipId,
        amountMinor: BigInt(parsed.data.amountMinor),
        currencyCode: parsed.data.currencyCode,
      }),
      200,
    );
  });

  app.post("/memberships/:membershipId/operator-limit/removal", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    if (
      !caller.memberships.some(
        (membership) => membership.role === "BRANCH_ADMIN" || membership.role === "SUB_AGENT_ADMIN",
      )
    ) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const membershipId = routeId(request.params, "membershipId");
    if (!membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.clearOperatorCap({
        actorUserId: caller.appUserId,
        membershipId,
      }),
      200,
    );
  });

  app.post("/branches", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = createBranchSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const mainAgentId = mainAdminTenant(caller, parsed.data.mainAgentId);
    if (!mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.createBranch({
        mainAgentId,
        code: parsed.data.code,
        name: parsed.data.name,
      }),
      201,
    );
  });

  app.post("/branches/:subAgentId/deactivation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const subAgentId = routeId(request.params, "subAgentId");
    if (!subAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const mainAgentId = mainAdminTenant(caller, undefined);
    if (!mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.authorization.deactivateBranch({ mainAgentId, subAgentId });
    if (result.status === "not_found") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(reply, result, 200);
  });

  app.post("/branch-administrators", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = staffGrantSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.role && parsed.data.role !== "BRANCH_ADMIN") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (rejectsImpersonation(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = mainAdminTenant(caller, parsed.data.mainAgentId);
    if (!mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.authorization.grantBranchAdmin({
      mainAgentId,
      subAgentId: parsed.data.subAgentId,
      authUserId: parsed.data.authUserId,
      displayName: parsed.data.displayName,
    });
    if (result.status === "not_found") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(reply, result, 201);
  });

  app.post("/branch-administrators/:membershipId/deactivation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = routeId(request.params, "membershipId");
    if (!membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const mainAgentId = mainAdminTenant(caller, undefined);
    if (!mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.authorization.deactivateBranchAdmin({
      mainAgentId,
      membershipId,
    });
    if (result.status === "not_found") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(reply, result, 200);
  });

  app.post("/operators", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = staffGrantSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.role && parsed.data.role !== "OPERATOR") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (rejectsImpersonation(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const branch = branchAdminScope(caller, parsed.data.subAgentId);
    if (!branch) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (parsed.data.mainAgentId && parsed.data.mainAgentId !== branch.mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.authorization.inviteOperator({
        mainAgentId: branch.mainAgentId,
        subAgentId: branch.subAgentId,
        authUserId: parsed.data.authUserId,
        displayName: parsed.data.displayName,
      }),
      201,
    );
  });

  app.post("/operators/:membershipId/deactivation", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = routeId(request.params, "membershipId");
    if (!membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const branches = caller.memberships.filter((membership) => membership.role === "BRANCH_ADMIN");
    if (branches.length === 0) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    let deactivated = false;
    for (const branch of branches) {
      const result = await options.authorization.deactivateOperator({
        mainAgentId: branch.mainAgentId,
        subAgentId: branch.subAgentId,
        membershipId,
      });
      if (result.status === "ok") {
        sendWrite(reply, result, 200);
        deactivated = true;
        break;
      }
    }
    if (!deactivated) {
      reply.code(403).send({ error: "forbidden" });
    }
  });

  app.post("/document-reviewers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = staffGrantSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.role && parsed.data.role !== "DOCUMENT_REVIEWER") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const mainAgentId = mainAdminTenant(caller, parsed.data.mainAgentId);
    if (!mainAgentId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const result = await options.authorization.grantDocumentReviewer({
      mainAgentId,
      subAgentId: parsed.data.subAgentId,
      authUserId: parsed.data.authUserId,
      displayName: parsed.data.displayName,
    });
    if (result.status === "not_found") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(reply, result, 201);
  });

  app.post("/platform-grants", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    reply.code(403).send({ error: "forbidden" });
  });

  app.get("/me", async (request, reply) => {
    const started = Date.now();
    const authenticated = await options.authenticate(request.headers.authorization);
    if (authenticated.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (authenticated.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const caller = authenticated.principal;
    const parsed = sessionQuerySchema.safeParse(request.query);
    if (!parsed.success || parsed.data.customerId) {
      reply.code(parsed.success ? 403 : 400).send({
        error: parsed.success ? "forbidden" : "invalid_request",
      });
      return;
    }
    if (rejectsImpersonation(caller, parsed.data)) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const durationMs = Date.now() - started;
    reply.header("x-me-duration-ms", String(durationMs));
    if (typeof authenticated.membershipQueryMs === "number") {
      reply.header("x-membership-duration-ms", String(authenticated.membershipQueryMs));
    }
    request.log.info({
      event: "me",
      durationMs,
      membershipQueryMs: authenticated.membershipQueryMs,
      requestId: request.id,
    });
    reply.code(200).send(principalResponseSchema.parse(caller));
  });

  app.post("/me/password", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = changeOwnPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const result = await options.authorization.changeOwnPassword(caller.appUserId, parsed.data);
    if (result.status === "current_password") {
      reply.code(401).send({ error: "current_password" });
      return;
    }
    if (result.status === "invalid") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (result.status !== "ok") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    reply.code(200).send({ changed: true });
  });

  app.patch("/me/sign-in", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = updateOwnSignInSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({
        error: "invalid_request",
        message: "Use 2 to 32 characters: letters, numbers, and . _ -. Enter the current password.",
      });
      return;
    }
    const result = await options.authorization.updateOwnSignIn(caller.appUserId, parsed.data);
    if (result.status === "current_password") {
      reply.code(401).send({ error: "current_password", message: "The current password is incorrect." });
      return;
    }
    if (result.status === "conflict") {
      reply.code(409).send({ error: "conflict", message: "That username is already in use." });
      return;
    }
    if (result.status === "not_ready") {
      reply.code(400).send({
        error: "not_ready",
        message: "The account could not be updated because the server has not been updated yet.",
      });
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found", message: "The account could not be updated." });
      return;
    }
    if (result.status !== "ok") {
      reply.code(400).send({
        error: "invalid_request",
        message: "Use 2 to 32 characters: letters, numbers, and . _ -. A password can be at most 72 characters.",
      });
      return;
    }
    reply.code(200).send(result.value);
  });

  app.get("/me/workplace", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const header = request.headers["x-membership-id"];
    const membershipValue = Array.isArray(header) ? header[0] : header;
    const membershipId =
      typeof membershipValue === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(membershipValue)
        ? membershipValue
        : undefined;
    if (!membershipId || !caller.memberships.some((membership) => membership.id === membershipId)) {
      reply.code(membershipId ? 403 : 400).send({ error: membershipId ? "forbidden" : "invalid_request" });
      return;
    }
    const workplace = await options.authorization.readWorkplace(caller.appUserId, membershipId);
    if (!workplace) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(workplace);
  });

  app.get("/me/transfers", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const parsed = sessionQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (parsed.data.customerId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (parsed.data.operatorId && parsed.data.operatorId !== caller.appUserId) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const operatorMemberships = caller.memberships.filter(
      (membership) => membership.role === "OPERATOR",
    );
    if (
      parsed.data.membershipId &&
      !operatorMemberships.some((membership) => membership.id === parsed.data.membershipId)
    ) {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const membershipIds = parsed.data.membershipId
      ? [parsed.data.membershipId]
      : operatorMemberships.map((membership) => membership.id);
    const transfers = await options.authorization.listHandledTransfers(membershipIds);
    reply.code(200).send(handledTransfersResponseSchema.parse({ transfers }));
  });
}

function routeId(params: unknown, key: string): string | undefined {
  if (typeof params !== "object" || params === null || !(key in params)) {
    return undefined;
  }
  const value = (params as Record<string, unknown>)[key];
  return typeof value === "string" && sessionId.test(value) ? value : undefined;
}

const sessionId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canManageMainAgents(caller: Principal): boolean {
  return (
    caller.platformRoles.includes("PLATFORM_ADMIN") ||
    caller.platformRoles.includes("PLATFORM_FINANCE")
  );
}

function mainAdminTenant(caller: Principal, requested: string | undefined): string | undefined {
  const tenants = [
    ...new Set(
      caller.memberships
        .filter((membership) => membership.role === "MAIN_ADMIN")
        .map((membership) => membership.mainAgentId),
    ),
  ];
  if (requested) {
    return tenants.includes(requested) ? requested : undefined;
  }
  return tenants.length === 1 ? tenants[0] : undefined;
}

function branchAdminScope(
  caller: Principal,
  subAgentId: string,
): { mainAgentId: string; subAgentId: string } | undefined {
  const membership = caller.memberships.find(
    (candidate) => candidate.role === "BRANCH_ADMIN" && candidate.subAgentId === subAgentId,
  );
  if (!membership) {
    return undefined;
  }
  return { mainAgentId: membership.mainAgentId, subAgentId: membership.subAgentId };
}

function rejectsImpersonation(
  caller: Principal,
  input: { operatorId?: string; membershipId?: string },
): boolean {
  if (input.operatorId && input.operatorId !== caller.appUserId) {
    return true;
  }
  if (
    input.membershipId &&
    !caller.memberships.some((membership) => membership.id === input.membershipId)
  ) {
    return true;
  }
  return false;
}
