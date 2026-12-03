import {
  acceptInvitationSchema,
  createInvitedAccountSchema,
  updateInvitedPasswordSchema,
  branchCreateFieldErrors,
  branchRegionIssue,
  createBranchUserSchema,
  createSubAgentSchema,
  outletCreateContext,
  updateBranchUserSchema,
  updateSubAgentSchema,
  updateTenantUserSchema,
  type PublishedRequirementVersion,
} from "@remit/contracts";
import type { AgentLegalRepository, BranchAdminRepository, IssuedInvitation, Principal, StaffScope } from "@remit/db";
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";
import type { ConfirmedIdentity } from "./identity";
import { invitationAcceptLink, invitationPasswordLink, type InvitationDelivery } from "./invitation-mail";
import type { PasswordReset } from "./password-reset";

type BranchRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  confirmIdentity: (authorizationHeader: string | undefined) => Promise<ConfirmedIdentity>;
  branches: BranchAdminRepository;
  deliverInvitation: InvitationDelivery;
  passwordReset?: PasswordReset;
  agentLegal?: AgentLegalRepository;
};

const mainAdminRoles = ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"] as const;
const branchAdminRoles = ["BRANCH_ADMIN", "SUB_AGENT_ADMIN"] as const;
const resourceId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerBranchRoutes(app: FastifyInstance, options: BranchRouteOptions): void {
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

  function membership(
    principal: Principal,
    header: string | string[] | undefined,
    roles: readonly string[],
  ): Principal["memberships"][number] | "missing" | "forbidden" {
    const value = Array.isArray(header) ? header[0] : header;
    if (!value || !resourceId.test(value)) {
      return "missing";
    }
    const selected = principal.memberships.find((item) => item.id === value);
    if (!selected || !roles.includes(selected.role)) {
      return "forbidden";
    }
    return selected;
  }

  function sendWrite(reply: Reply, result: { status: string; value?: unknown; reason?: string }, successCode: number): void {
    if (result.status === "ok") {
      reply.code(successCode).send(publicInvitation(result.value));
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
      result.status === "not_found"
        ? "not_found"
        : result.status === "conflict"
          ? "conflict"
          : result.status === "invalid"
            ? "invalid_request"
            : result.status === "inactive"
              ? "inactive"
              : result.status === "expired"
                ? "expired"
                : "forbidden";
    reply.code(status).send({ error });
  }

  app.get("/agent/sub-agents", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    if (selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const listed = await options.branches.listBranches(selected.mainAgentId);
    reply.code(listed ? 200 : 404).send(listed ?? { error: "not_found" });
  });

  app.get("/agent/sub-agents/outlet-requirements", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    if (selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (!options.agentLegal) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    const query = request.query as { country?: unknown; region?: unknown };
    const country = typeof query.country === "string" ? query.country : "";
    const region = typeof query.region === "string" ? query.region : "";
    const versions = await publishedOutletVersions(options.agentLegal);
    reply.code(200).send(outletCreateContext(versions, country, region));
  });

  app.post("/agent/sub-agents", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = createSubAgentSchema.safeParse(request.body);
    if (selected === "missing" || !key) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (!parsed.success) {
      const body = recordOf(request.body);
      reply.code(400).send({ error: "invalid_request", fields: branchCreateFieldErrors(parsed.error.issues, body) });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (options.agentLegal) {
      const listed = parsed.data.copyMainAgentAddress ? await options.branches.listBranches(selected.mainAgentId) : null;
      const country = parsed.data.copyMainAgentAddress ? listed?.mainAgentAddress.countryCode ?? "" : parsed.data.countryCode ?? "";
      const region = parsed.data.copyMainAgentAddress ? listed?.mainAgentAddress.region ?? "" : parsed.data.region ?? "";
      const versions = await publishedOutletVersions(options.agentLegal);
      const issue = branchRegionIssue(region, outletCreateContext(versions, country, region).publishedRegions);
      if (issue) {
        reply.code(400).send({ error: "invalid_request", fields: { region: issue } });
        return;
      }
    }
    const result = await options.branches.createBranch(
      principal.appUserId,
      selected.mainAgentId,
      key,
      parsed.data,
    );
    if (result.status !== "ok") {
      if (result.status === "conflict" && result.reason === "code") {
        reply.code(409).send({
          error: "conflict",
          field: "code",
          message: "This branch code is already used under this main agent.",
        });
        return;
      }
      if (result.status === "conflict" && result.reason === "username") {
        reply.code(409).send({
          error: "conflict",
          field: "administratorUsername",
          message: "This username is already in use.",
        });
        return;
      }
      sendWrite(reply, result, 201);
      return;
    }
    if (!result.value.token) {
      reply.code(result.value.replay ? 200 : 201).send({
        ...result.value.branch,
        invitationStatus: result.value.branch.invitationStatus,
        signInState: result.value.branch.signInState,
        replay: result.value.replay,
      });
      return;
    }
    const deliveryStatus = await deliver(options, result.value);
    reply.code(result.value.replay ? 200 : 201).send({
      ...result.value.branch,
      invitationStatus:
        deliveryStatus === "FAILED"
          ? "PENDING · FAILED"
          : deliveryStatus === "SENT"
            ? "PENDING · SENT"
            : result.value.branch.invitationStatus,
      deliveryStatus,
      replay: result.value.replay,
    });
  });

  app.get("/agent/sub-agents/:subAgentId", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    const subAgentId = routeId(request.params, "subAgentId");
    if (selected === "missing" || !subAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const branch = await options.branches.readBranch(selected.mainAgentId, subAgentId);
    if (!branch) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send(branch);
  });

  app.put("/agent/sub-agents/:subAgentId", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    const subAgentId = routeId(request.params, "subAgentId");
    const parsed = updateSubAgentSchema.safeParse(request.body);
    if (selected === "missing" || !subAgentId || !parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.branches.updateBranch(principal.appUserId, selected.mainAgentId, subAgentId, parsed.data),
      200,
    );
  });

  app.post("/agent/sub-agents/:subAgentId/activation", async (request, reply) => {
    await changeStatus(options, request, reply, "ACTIVE");
  });

  app.post("/agent/sub-agents/:subAgentId/suspension", async (request, reply) => {
    await changeStatus(options, request, reply, "SUSPENDED");
  });

  app.post("/agent/sub-agents/:subAgentId/invitation", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    const subAgentId = routeId(request.params, "subAgentId");
    if (selected === "missing" || !subAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const issued = await options.branches.reissueInvitation(selected.mainAgentId, subAgentId);
    if (issued.status !== "ok") {
      sendWrite(reply, issued, 200);
      return;
    }
    const deliveryStatus = await deliver(options, issued.value);
    const branch = await options.branches.readBranch(selected.mainAgentId, subAgentId);
    reply.code(200).send({ ...branch, deliveryStatus });
  });

  app.post("/agent/sub-agents/:subAgentId/invitation-link", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    const subAgentId = routeId(request.params, "subAgentId");
    if (selected === "missing" || !subAgentId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const issued = await options.branches.reissueInvitation(selected.mainAgentId, subAgentId);
    if (issued.status !== "ok" || !issued.value.token) {
      sendWrite(reply, issued, 200);
      return;
    }
    reply.code(200).send({ link: invitationAcceptLink(issued.value.token) });
  });

  app.get("/agent/users", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], mainAdminRoles);
    if (selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const users = await options.branches.listTenantStaff(selected.mainAgentId, principal.appUserId);
    if (!users) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    const missing = users.filter((user) => user.email.trim().length === 0 && user.authUserId.length > 0);
    const signInEmails =
      missing.length > 0 && options.passwordReset
        ? await options.passwordReset.lookupEmails(missing.map((user) => user.authUserId))
        : new Map<string, string>();
    reply.code(200).send({
      users: users.map((user) => ({
        membershipId: user.membershipId,
        name: user.name,
        email: user.email.trim() || signInEmails.get(user.authUserId) || "",
        role: user.role,
        branchId: user.branchId,
        branchName: user.branchName,
        branchCode: user.branchCode,
        membershipStatus: user.membershipStatus,
        invitationStatus: user.invitationStatus,
        self: user.self,
      })),
    });
  });

  app.patch("/agent/users/:membershipId", async (request, reply) => {
    await editStaff(options, request, reply, mainAdminRoles, false);
  });

  app.post("/agent/users/:membershipId/password-reset", async (request, reply) => {
    await resetPassword(options, request, reply, mainAdminRoles, false);
  });

  app.get("/branch/users", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], branchAdminRoles);
    if (selected === "missing") {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const branch = await options.branches.readBranch(selected.mainAgentId, selected.subAgentId);
    if (!branch) {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    reply.code(200).send({
      branchId: branch.id,
      branchName: branch.name,
      branchCode: branch.code,
      staff: branch.staff,
    });
  });

  app.post("/branch/users", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], branchAdminRoles);
    const key = idempotencyKey(request.headers["idempotency-key"]);
    const parsed = createBranchUserSchema.safeParse(request.body);
    if (selected === "missing" || !key || !parsed.success) {
      reply.code(400).send({
        error: "invalid_request",
        message: !parsed.success
          ? "Use 2 to 32 characters: letters, numbers, and . _ -. Enter a password of at most 72 characters."
          : "The user could not be saved. Try Create user again.",
      });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const token = randomBytes(32).toString("hex");
    const result = await options.branches.createBranchOperator(
      principal.appUserId,
      selected.mainAgentId,
      selected.subAgentId,
      key,
      { ...parsed.data, token },
    );
    if (result.status !== "ok") {
      const status =
        result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : result.status === "invalid" ? 400 : result.status === "inactive" ? 409 : 403;
      reply.code(status).send({
        error: result.status === "invalid" ? "invalid_request" : result.status,
        message: invitedAccountMessage(result.status, result.reason),
      });
      return;
    }
    reply.code(result.value.replay ? 200 : 201).send({
      membershipId: result.value.membershipId,
      username: result.value.username,
      role: "OPERATOR",
      branchId: selected.subAgentId,
      link: result.value.replay ? null : invitationPasswordLink(token),
      replay: result.value.replay,
    });
  });

  app.post("/branch/users/:membershipId/update-link", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], branchAdminRoles);
    const membershipId = routeId(request.params, "membershipId");
    if (selected === "missing" || !membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    const token = randomBytes(32).toString("hex");
    const result = await options.branches.reissuePasswordLink(
      principal.appUserId,
      selected.mainAgentId,
      selected.subAgentId,
      membershipId,
      token,
    );
    if (result.status !== "ok") {
      const status = result.status === "not_found" ? 404 : result.status === "invalid" ? 400 : 403;
      reply.code(status).send({
        error: result.status === "invalid" ? "invalid_request" : result.status,
        message: invitedAccountMessage(result.status, result.reason),
      });
      return;
    }
    reply.code(200).send({ link: invitationPasswordLink(token), username: result.value.username });
  });

  app.post("/branch/users/:membershipId/disable", async (request, reply) => {
    const principal = await caller(request, reply);
    if (!principal) {
      return;
    }
    const selected = membership(principal, request.headers["x-membership-id"], branchAdminRoles);
    const membershipId = routeId(request.params, "membershipId");
    if (selected === "missing" || !membershipId) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (selected === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    sendWrite(
      reply,
      await options.branches.disableOperator(
        principal.appUserId,
        selected.mainAgentId,
        selected.subAgentId,
        membershipId,
      ),
      200,
    );
  });

  app.patch("/branch/users/:membershipId", async (request, reply) => {
    await editStaff(options, request, reply, branchAdminRoles, true);
  });

  app.post("/branch/users/:membershipId/password-reset", async (request, reply) => {
    await resetPassword(options, request, reply, branchAdminRoles, true);
  });

  app.post("/invitations/password", async (request, reply) => {
    const parsed = updateInvitedPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({
        error: "invalid_request",
        message: "Enter a password of at most 72 characters.",
      });
      return;
    }
    const result = await options.branches.updatePasswordFromLink(parsed.data);
    if (result.status === "ok") {
      reply.code(200).send({ username: result.value.username });
      return;
    }
    const status =
      result.status === "not_found" ? 404 : result.status === "invalid" ? 400 : result.status === "expired" ? 403 : 403;
    reply.code(status).send({
      error: result.status === "invalid" ? "invalid_request" : result.status,
      message: invitedAccountMessage(result.status, result.reason),
    });
  });

  app.post("/invitations/account", async (request, reply) => {
    const parsed = createInvitedAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({
        error: "invalid_request",
        message: "Use 2 to 32 characters: letters, numbers, and . _ -. Enter a password of at most 72 characters.",
      });
      return;
    }
    const result = await options.branches.createInvitedAccount(parsed.data);
    if (result.status === "ok") {
      reply.code(201).send({
        membershipId: result.value.membershipId,
        role: result.value.role,
        mainAgentId: result.value.mainAgentId,
        subAgentId: result.value.subAgentId,
      });
      return;
    }
    const status =
      result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : result.status === "invalid" ? 400 : 403;
    reply.code(status).send({
      error: result.status === "invalid" ? "invalid_request" : result.status,
      message: invitedAccountMessage(result.status, result.reason),
    });
  });

  app.post("/invitations/accept", async (request, reply) => {
    const parsed = acceptInvitationSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400).send({ error: "invalid_request" });
      return;
    }
    const identity = await options.confirmIdentity(request.headers.authorization);
    if (identity.status === "unauthorized") {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (identity.status === "unconfirmed") {
      reply.code(403).send({ error: "unconfirmed" });
      return;
    }
    sendWrite(
      reply,
      await options.branches.acceptInvitation({
        authUserId: identity.authUserId,
        email: identity.email.trim().toLowerCase(),
        token: parsed.data.token,
      }),
      200,
    );
  });
}

async function editStaff(
  options: BranchRouteOptions,
  request: {
    headers: { authorization?: string; "x-membership-id"?: string | string[] };
    params: unknown;
    body: unknown;
  },
  reply: Reply,
  roles: readonly string[],
  branchScoped: boolean,
): Promise<void> {
  const selected = await selectedMembership(options, request, reply, roles);
  const membershipId = routeId(request.params, "membershipId");
  const parsed = (branchScoped ? updateBranchUserSchema : updateTenantUserSchema).safeParse(request.body);
  if (!selected || !membershipId || !parsed.success) {
    if (selected !== undefined) {
      reply.code(400).send({ error: "invalid_request" });
    }
    return;
  }
  const result = await options.branches.updateStaff(
    selected.actorUserId,
    {
      mainAgentId: selected.mainAgentId,
      subAgentId: branchScoped ? selected.subAgentId : undefined,
    },
    membershipId,
    parsed.data,
  );
  if (result.status === "ok") {
    reply.code(200).send({ membershipId: result.value.membershipId });
    return;
  }
  const status = result.status === "not_found" ? 404 : result.status === "conflict" ? 409 : 403;
  const error = result.status === "not_found" ? "not_found" : result.status === "conflict" ? "conflict" : "forbidden";
  reply.code(status).send({ error });
}

async function resetPassword(
  options: BranchRouteOptions,
  request: {
    headers: { authorization?: string; "x-membership-id"?: string | string[] };
    params: unknown;
  },
  reply: Reply,
  roles: readonly string[],
  branchScoped: boolean,
): Promise<void> {
  const selected = await selectedMembership(options, request, reply, roles);
  const membershipId = routeId(request.params, "membershipId");
  if (!selected || !membershipId) {
    if (selected !== undefined) {
      reply.code(400).send({ error: "invalid_request" });
    }
    return;
  }
  if (!options.passwordReset) {
    reply.code(409).send({ error: "password_reset_unavailable" });
    return;
  }
  const scope: StaffScope = {
    mainAgentId: selected.mainAgentId,
    subAgentId: branchScoped ? selected.subAgentId : undefined,
  };
  const account = await options.branches.staffSignIn(scope, membershipId);
  if (!account) {
    reply.code(404).send({ error: "not_found" });
    return;
  }
  const email = account.email || (await options.passwordReset.lookupEmail(account.authUserId)) || "";
  if (!email || !(await options.passwordReset.send(email))) {
    reply.code(409).send({ error: "password_reset_unavailable" });
    return;
  }
  await options.branches.recordPasswordReset(selected.actorUserId, selected.mainAgentId, membershipId);
  reply.code(200).send({ sent: true });
}

async function selectedMembership(
  options: BranchRouteOptions,
  request: { headers: { authorization?: string; "x-membership-id"?: string | string[] } },
  reply: Reply,
  roles: readonly string[],
): Promise<{ actorUserId: string; mainAgentId: string; subAgentId: string } | undefined | null> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({
      error: authenticated.status === "unauthorized" ? "unauthorized" : "forbidden",
    });
    return undefined;
  }
  const value = Array.isArray(request.headers["x-membership-id"])
    ? request.headers["x-membership-id"][0]
    : request.headers["x-membership-id"];
  if (!value || !resourceId.test(value)) {
    return null;
  }
  const selected = authenticated.principal.memberships.find((item) => item.id === value && roles.includes(item.role));
  if (!selected) {
    reply.code(403).send({ error: "forbidden" });
    return undefined;
  }
  return {
    actorUserId: authenticated.principal.appUserId,
    mainAgentId: selected.mainAgentId,
    subAgentId: selected.subAgentId,
  };
}

async function changeStatus(
  options: BranchRouteOptions,
  request: { headers: { authorization?: string; "x-membership-id"?: string | string[] }; params: unknown },
  reply: Reply,
  status: "ACTIVE" | "SUSPENDED",
): Promise<void> {
  const authenticated = await options.authenticate(request.headers.authorization);
  if (authenticated.status !== "active") {
    reply.code(authenticated.status === "unauthorized" ? 401 : 403).send({
      error: authenticated.status === "unauthorized" ? "unauthorized" : "forbidden",
    });
    return;
  }
  const value = Array.isArray(request.headers["x-membership-id"])
    ? request.headers["x-membership-id"][0]
    : request.headers["x-membership-id"];
  const selected = authenticated.principal.memberships.find(
    (item) => item.id === value && (item.role === "MAIN_ADMIN" || item.role === "MAIN_AGENT_ADMIN"),
  );
  const subAgentId = routeId(request.params, "subAgentId");
  if (!value || !subAgentId) {
    reply.code(400).send({ error: "invalid_request" });
    return;
  }
  if (!selected) {
    reply.code(403).send({ error: "forbidden" });
    return;
  }
  const result = await options.branches.setBranchStatus(
    authenticated.principal.appUserId,
    selected.mainAgentId,
    subAgentId,
    status,
  );
  if (result.status !== "ok") {
    reply.code(result.status === "not_found" ? 404 : 403).send({
      error: result.status === "not_found" ? "not_found" : "forbidden",
    });
    return;
  }
  reply.code(200).send(result.value);
}

async function deliver(options: BranchRouteOptions, invitation: IssuedInvitation): Promise<string> {
  if (!invitation.token) {
    return invitation.deliveryStatus;
  }
  const sent = await options.deliverInvitation({
    to: invitation.email,
    agentName: invitation.agentName,
    token: invitation.token,
  });
  return options.branches.recordDelivery(invitation.invitationId, sent.delivered);
}

function invitedAccountMessage(status: string, reason?: string): string {
  if (reason?.startsWith("detail:")) {
    return reason.slice("detail:".length);
  }
  if (reason === "service") {
    return "The account service is unavailable.";
  }
  if (reason === "not_ready") {
    return "The account could not be created because the server has not been updated yet.";
  }
  if (reason === "password_too_long") {
    return "The password cannot be longer than 72 characters.";
  }
  if (reason === "password_empty") {
    return "Enter a password.";
  }
  if (reason === "username") {
    return status === "conflict"
      ? "That username is already in use. Sign in and accept instead."
      : "Use 2 to 32 characters: letters, numbers, and . _ -.";
  }
  if (reason === "accepted") {
    return "This invitation was already accepted. Sign in with that username and password.";
  }
  if (status === "expired") {
    return "This invitation link has expired. Ask for a new link.";
  }
  if (status === "not_found") {
    return "This invitation link is not valid.";
  }
  if (status === "forbidden") {
    return "This invitation can no longer be accepted.";
  }
  if (status === "inactive") {
    return "This branch cannot add users.";
  }
  return "The account could not be created. Check the username and password, then try again.";
}

function publicInvitation(value: unknown): unknown {
  if (!value || typeof value !== "object") {
    return value;
  }
  const record = { ...(value as Record<string, unknown>) };
  delete record.token;
  return record;
}

function idempotencyKey(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return value && /^[A-Za-z0-9._:-]{8,200}$/.test(value) ? value : undefined;
}

function routeId(params: unknown, key: string): string | undefined {
  if (typeof params !== "object" || params === null || !(key in params)) {
    return undefined;
  }
  const value = (params as Record<string, unknown>)[key];
  return typeof value === "string" && resourceId.test(value) ? value : undefined;
}

type Reply = { code: (status: number) => { send: (body: unknown) => unknown } };

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

async function publishedOutletVersions(agentLegal: AgentLegalRepository): Promise<PublishedRequirementVersion[]> {
  const rows = await agentLegal.listRequirements();
  return rows
    .filter((row) => row.status === "PUBLISHED")
    .map((row) => ({
      id: row.id,
      versionNumber: row.versionNumber,
      countryCode: row.jurisdictionCountry,
      region: row.jurisdictionRegion,
      basis: row.jurisdictionBasis,
      entityType: row.entityType,
      legalRelationship: row.legalRelationship,
      noDocumentsRequired: row.noDocumentsRequired,
      items: row.preview.items,
    }));
}
