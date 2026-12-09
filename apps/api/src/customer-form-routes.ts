import {
  createCustomerFormSchema,
  intakeDraftSchema,
  legalNameSchema,
  startIntakeSchema,
  updateCustomerFormSchema,
} from "@remit/contracts";
import type { CustomerFormRepository, Principal } from "@remit/db";
import type { FastifyInstance } from "fastify";
import type { Authenticated } from "./authenticate";

type CustomerFormRouteOptions = {
  authenticate: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  forms: CustomerFormRepository;
  prepareSubmit?: (
    intakeId: string,
    body: {
      confirmNames?: boolean;
      givenNameConfirmed?: boolean;
      firstName?: string | null;
      lastName?: string | null;
      answers?: Record<string, string>;
      documentType?: "PASSPORT" | "NATIONAL_ID" | "RESIDENCE_PERMIT" | "OTHER";
      issuingCountry?: string;
      expiryDate?: string;
      documentNumber?: string;
    },
  ) => Promise<{ ok: true } | { ok: false; error: string; feedback?: string }>;
};

const routeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerCustomerFormRoutes(app: FastifyInstance, options: CustomerFormRouteOptions): void {
  async function principal(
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

  function send<T extends { status: string }>(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    result: T,
    explanation?: string,
  ): void {
    if (result.status === "ok" && "value" in result) {
      reply.code(200).send(result.value);
      return;
    }
    if (result.status === "not_found") {
      reply.code(404).send({ error: "not_found" });
      return;
    }
    if (result.status === "forbidden") {
      reply.code(403).send({ error: "forbidden" });
      return;
    }
    if (result.status === "conflict") {
      const reason = "reason" in result && typeof result.reason === "string" ? result.reason : "conflict";
      const field = "field" in result && typeof result.field === "string" ? result.field : undefined;
      reply.code(409).send({
        error: reason,
        ...(field ? { field } : {}),
        ...(explanation ? { explanation } : {}),
      });
      return;
    }
    const field = "field" in result && typeof result.field === "string" ? result.field : undefined;
    const reason = "reason" in result && typeof result.reason === "string" ? result.reason : "invalid";
    reply.code(400).send(field ? { error: reason, field } : { error: reason });
  }

  app.get("/customer-form-regions", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const header = request.headers["x-membership-id"];
    const membershipValue = Array.isArray(header) ? header[0] : header;
    const query = request.query as { country?: string; role?: string };
    const country = query.country?.trim().toUpperCase() ?? "";
    const role = query.role === "RECEIVER" ? "RECEIVER" : query.role === "SENDER" ? "SENDER" : undefined;
    if (!membershipValue || !routeUuid.test(membershipValue) || !/^[A-Z]{2}$/.test(country) || !role) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(
      reply,
      await options.forms.publishedRegions({
        actorUserId: caller.appUserId,
        membershipId: membershipValue,
        country,
        intakeRole: role,
      }),
    );
  });

  app.get("/customer-forms", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    send(reply, await options.forms.list(caller.appUserId));
  });

  app.post("/customer-forms/demonstrations", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    send(reply, await options.forms.ensureDemonstrations(caller.appUserId));
  });

  app.post("/customer-forms", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    const body = createCustomerFormSchema.safeParse(request.body);
    if (!body.success) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.create({ actorUserId: caller.appUserId, ...body.data }));
  });

  app.get("/customer-forms/:formId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    const params = request.params as { formId?: string };
    const query = request.query as { employmentStatus?: string };
    if (!params.formId || !routeUuid.test(params.formId)) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.read({
      actorUserId: caller.appUserId,
      formId: params.formId,
      employmentStatus: query.employmentStatus,
    }));
  });

  app.put("/customer-forms/:formId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    const params = request.params as { formId?: string };
    const body = updateCustomerFormSchema.safeParse(request.body);
    if (!params.formId || !routeUuid.test(params.formId) || !body.success) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.updateDraft({ actorUserId: caller.appUserId, formId: params.formId, ...body.data }));
  });

  app.post("/customer-forms/:formId/revision", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    const params = request.params as { formId?: string };
    if (!params.formId || !routeUuid.test(params.formId)) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.revise({ actorUserId: caller.appUserId, formId: params.formId }));
  });

  app.post("/customer-forms/:formId/publication", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller || !admin(caller, reply)) {
      return;
    }
    const params = request.params as { formId?: string };
    if (!params.formId || !routeUuid.test(params.formId)) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.publish({ actorUserId: caller.appUserId, formId: params.formId }));
  });

  app.get("/customer-intake-form", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    if (!membershipId) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.previewIntake({ actorUserId: caller.appUserId, membershipId }));
  });

  app.post("/customer-intakes", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const body = startIntakeSchema.safeParse(request.body ?? {});
    if (!membershipId || !body.success) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    const result = await options.forms.startIntake({
      actorUserId: caller.appUserId,
      membershipId,
      intakeRole: body.data.intakeRole,
      capture: body.data.capture,
      whatsappE164: body.data.whatsappE164 ?? null,
      consent: body.data.consent,
      remittanceId: body.data.remittanceId ?? null,
      residenceCountry: body.data.residenceCountry ?? null,
      residenceRegion: body.data.residenceRegion ?? null,
    });
    const explanation = result.status === "conflict" && result.reason === "no_approved_form"
      ? "No published sender form is available for this outlet. Ask a platform administrator to publish a default sender form."
      : result.status === "conflict" && result.reason === "ambiguous_rule"
        ? "More than one published sender form matches this outlet. Ask a platform administrator to remove the overlap."
        : undefined;
    send(reply, result, explanation);
  });

  app.get("/customer-intakes/:intakeId", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const params = request.params as { intakeId?: string };
    if (!membershipId || !params.intakeId || !routeUuid.test(params.intakeId)) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    send(reply, await options.forms.readIntake({
      actorUserId: caller.appUserId,
      membershipId,
      intakeId: params.intakeId,
    }));
  });

  app.put("/customer-intakes/:intakeId", async (request, reply) => {
    await writeIntake(request, reply, false);
  });

  app.post("/customer-intakes/:intakeId/submission", async (request, reply) => {
    await writeIntake(request, reply, true);
  });

  app.post("/customers/:customerId/documents/:documentId/legal-name", async (request, reply) => {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const params = request.params as { customerId?: string; documentId?: string };
    const body = legalNameSchema.safeParse(request.body);
    if (!params.customerId || !params.documentId || !routeUuid.test(params.customerId) || !routeUuid.test(params.documentId) || !body.success) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    const result = await options.forms.recordLegalName({
      actorUserId: caller.appUserId,
      customerId: params.customerId,
      documentId: params.documentId,
      legalName: body.data.legalName,
    });
    if (result.status === "ok" && result.value.singleNameReview) {
      reply.code(200).send({
        ...result.value,
        explanation: "This document has one legal name. It is waiting for manual review and was not split into a surname.",
      });
      return;
    }
    send(reply, result);
  });

  async function writeIntake(
    request: { headers: { authorization?: string; "x-membership-id"?: string | string[] }; params: unknown; body: unknown },
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    submit: boolean,
  ): Promise<void> {
    const caller = await principal(request, reply);
    if (!caller) {
      return;
    }
    const membershipId = membershipHeader(request.headers["x-membership-id"]);
    const params = request.params as { intakeId?: string };
    const body = intakeDraftSchema.safeParse(request.body ?? {});
    if (!membershipId || !params.intakeId || !routeUuid.test(params.intakeId) || !body.success) {
      reply.code(400).send({ error: "invalid" });
      return;
    }
    const input = {
      actorUserId: caller.appUserId,
      membershipId,
      intakeId: params.intakeId,
      ...body.data,
    };
    if (submit && options.prepareSubmit) {
      const ready = await options.prepareSubmit(params.intakeId, body.data);
      if (!ready.ok) {
        reply.code(400).send({ error: ready.error, feedback: ready.feedback });
        return;
      }
    }
    send(reply, submit ? await options.forms.submitIntake(input) : await options.forms.saveIntake(input));
  }
}

function admin(
  caller: Principal,
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
): boolean {
  if (!caller.platformRoles.includes("PLATFORM_ADMIN")) {
    reply.code(403).send({ error: "forbidden" });
    return false;
  }
  return true;
}

function membershipHeader(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  return header && routeUuid.test(header) ? header : undefined;
}
