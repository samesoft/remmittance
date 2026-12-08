import { randomBytes } from "node:crypto";
import { Prisma, PrismaClient } from "./generated/prisma/client";
import { outletOperatingCountry, selectPublishedSenderForm, senderResidenceCountry, servingWorkspace } from "./sender-form";

const employmentStatuses = ["employed", "unemployed", "self_employed", "student", "retired", "other"] as const;
const catalog = [
  "first_name",
  "middle_name",
  "last_name",
  "date_of_birth",
  "residential_address",
  "nationality",
  "occupation",
  "employment_status",
  "employer_name",
  "mobile",
] as const;
const answerKeys = [
  "date_of_birth",
  "residential_address",
  "nationality",
  "occupation",
  "employment_status",
  "employer_name",
] as const;
const documentTypes = ["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"] as const;
const namePattern = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;

type CatalogKey = (typeof catalog)[number];
type Requirement = "REQUIRED" | "OPTIONAL" | "HIDDEN" | "CONDITIONAL";
type Effect = "required" | "optional" | "hidden";

export type FormResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "conflict"; reason: string; field?: string }
  | { status: "invalid"; reason: string; field?: string };

export type FormFieldView = {
  fieldKey: string;
  label: string;
  requirement: Requirement;
  sortOrder: number;
  conditionField: string | null;
  conditionEquals: string | null;
  effectiveRequirement: Effect;
};

export type FormView = {
  id: string;
  formKey: string;
  versionNumber: number;
  title: string;
  status: "DRAFT" | "PUBLISHED";
  scopeCountry: string | null;
  scopeRegion: string | null;
  countries: string[];
  intakeRole: "SENDER" | "RECEIVER";
  demonstration: boolean;
  createdById: string;
  publishedById: string | null;
  publishedAt: string | null;
  fields: FormFieldView[];
  documents: Array<{ documentType: string; requirement: "REQUIRED" | "OPTIONAL"; sides: "FRONT" | "FRONT_AND_BACK" }>;
};

export type IntakeView = {
  id: string;
  status: "DRAFT" | "SUBMITTED";
  formVersionId: string;
  versionNumber: number;
  formKey: string;
  residenceCountry: string | null;
  residenceRegion: string | null;
  outletCountry: string | null;
  outletName: string | null;
  intakeRole: "SENDER" | "RECEIVER";
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  mobile: string | null;
  answers: Record<string, string>;
  fields: FormFieldView[];
  documents: FormView["documents"];
  customerId: string | null;
  captureMode: "DEVICE" | "WHATSAPP";
  operatorStatus: string;
  deliveryStatus: string | null;
};

export type IntakePreview = {
  available: boolean;
  outletName: string;
  outletCountry: string | null;
  senderCountry: string | null;
  formVersionId: string | null;
  title: string | null;
  fields: FormFieldView[];
  documents: FormView["documents"];
  message: string | null;
};

export type SubmittedCustomer = {
  intakeId: string;
  formVersionId: string;
  customerId: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  residenceCountry: string | null;
  residenceRegion: string | null;
  nationality: string | null;
  employmentStatus: string | null;
  employerName: string | null;
};

type FieldInput = {
  fieldKey: string;
  label: string;
  requirement: Requirement;
  conditionField?: string | null;
  conditionEquals?: string | null;
};

type DocumentInput = { documentType: string; requirement: "REQUIRED" | "OPTIONAL"; sides?: "FRONT" | "FRONT_AND_BACK" };

type VersionRow = {
  id: string;
  formKey: string;
  versionNumber: number;
  title: string;
  status: "DRAFT" | "PUBLISHED";
  scopeCountry: string | null;
  scopeRegion: string | null;
  intakeRole: "SENDER" | "RECEIVER";
  mainAgentId: string | null;
  demonstration: boolean;
  createdById: string;
  publishedById: string | null;
  publishedAt: Date | null;
  fields: Array<{
    fieldKey: string;
    label: string;
    requirement: Requirement;
    sortOrder: number;
    conditionField: string | null;
    conditionEquals: string | null;
  }>;
  documents: Array<{ documentType: "PASSPORT" | "NATIONAL_ID" | "RESIDENCE_PERMIT" | "OTHER"; requirement: Requirement; sides: string }>;
  countries: Array<{ countryCode: string }>;
};

const versionInclude = {
  fields: { orderBy: { sortOrder: "asc" as const } },
  documents: { orderBy: { documentType: "asc" as const } },
  countries: { orderBy: { countryCode: "asc" as const } },
};

export type CustomerFormRepository = {
  list(actorUserId: string): Promise<FormResult<FormView[]>>;
  publishedRegions(input: {
    actorUserId: string;
    membershipId: string;
    country: string;
    intakeRole: "SENDER" | "RECEIVER";
  }): Promise<FormResult<{ regions: string[] }>>;
  read(input: { actorUserId: string; formId: string; employmentStatus?: string }): Promise<FormResult<FormView>>;
  create(input: {
    actorUserId: string;
    title: string;
    formKey?: string;
    scopeCountry: string | null;
    scopeRegion: string | null;
    intakeRole: "SENDER" | "RECEIVER";
    demonstration?: boolean;
    fields: FieldInput[];
    documents: DocumentInput[];
  }): Promise<FormResult<FormView>>;
  updateDraft(input: {
    actorUserId: string;
    formId: string;
    title?: string;
    fields: FieldInput[];
    documents: DocumentInput[];
    countries?: string[];
  }): Promise<FormResult<FormView>>;
  revise(input: { actorUserId: string; formId: string }): Promise<FormResult<FormView>>;
  publish(input: { actorUserId: string; formId: string }): Promise<FormResult<FormView>>;
  ensureDemonstrations(actorUserId: string): Promise<FormResult<FormView[]>>;
  previewIntake(input: {
    actorUserId: string;
    membershipId: string;
  }): Promise<FormResult<IntakePreview>>;
  startIntake(input: {
    actorUserId: string;
    membershipId: string;
    intakeRole?: "SENDER" | "RECEIVER";
    capture?: "device" | "whatsapp";
    whatsappE164?: string | null;
    consent?: boolean;
    remittanceId?: string | null;
    residenceCountry?: string | null;
    residenceRegion?: string | null;
  }): Promise<FormResult<IntakeView>>;
  readIntake(input: { actorUserId: string; membershipId: string; intakeId: string }): Promise<FormResult<IntakeView>>;
  saveIntake(input: IntakeWrite): Promise<FormResult<IntakeView>>;
  submitIntake(input: IntakeWrite): Promise<FormResult<SubmittedCustomer>>;
  recordLegalName(input: {
    actorUserId: string;
    customerId: string;
    documentId: string;
    legalName: string;
  }): Promise<FormResult<{ id: string; singleNameReview: boolean; recordedLegalName: string }>>;
};

export type IntakeWrite = {
  actorUserId: string;
  membershipId: string;
  intakeId: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  mobile?: string | null;
  residenceCountry?: string | null;
  residenceRegion?: string | null;
  answers?: Record<string, string>;
  markInProgress?: boolean;
};

export function createCustomerForms(prisma: PrismaClient): CustomerFormRepository {
  async function isPlatformAdmin(actorUserId: string): Promise<boolean> {
    const grant = await prisma.platformGrant.findFirst({
      where: { appUserId: actorUserId, role: "PLATFORM_ADMIN" },
      select: { id: true },
    });
    return grant !== null;
  }

  async function loadVersion(id: string): Promise<VersionRow | null> {
    return prisma.customerFormVersion.findUnique({ where: { id }, include: versionInclude });
  }

  return {
    async list(actorUserId) {
      if (!(await isPlatformAdmin(actorUserId))) {
        return { status: "forbidden" };
      }
      const rows = await prisma.customerFormVersion.findMany({
        include: versionInclude,
        orderBy: [{ formKey: "asc" }, { versionNumber: "desc" }],
      });
      return { status: "ok", value: rows.map((row) => presentForm(row, {})) };
    },

    async publishedRegions(input) {
      const operator = await loadOperator(prisma, input.actorUserId, input.membershipId);
      if (!operator) {
        return { status: "forbidden" };
      }
      const country = input.country.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) {
        return { status: "invalid", reason: "invalid", field: "residenceCountry" };
      }
      const rows = await prisma.customerFormVersion.findMany({
        where: {
          status: "PUBLISHED",
          intakeRole: input.intakeRole,
          scopeCountry: country,
          scopeRegion: { not: null },
        },
        select: { scopeRegion: true },
        distinct: ["scopeRegion"],
        orderBy: { scopeRegion: "asc" },
      });
      return {
        status: "ok",
        value: {
          regions: rows.flatMap((row) => (row.scopeRegion ? [row.scopeRegion] : [])),
        },
      };
    },

    async read(input) {
      if (!(await isPlatformAdmin(input.actorUserId))) {
        return { status: "forbidden" };
      }
      const row = await loadVersion(input.formId);
      if (!row) {
        return { status: "not_found" };
      }
      const answers: Record<string, string> = {};
      if (input.employmentStatus) {
        answers.employment_status = input.employmentStatus;
      }
      return { status: "ok", value: presentForm(row, answers) };
    },

    async create(input) {
      if (!(await isPlatformAdmin(input.actorUserId))) {
        return { status: "forbidden" };
      }
      const fields = normalizeFields(input.fields);
      if (fields.status !== "ok") {
        return fields;
      }
      const documents = normalizeDocuments(input.documents);
      if (documents.status !== "ok") {
        return documents;
      }
      const title = cleanLine(input.title, 120);
      if (!title) {
        return { status: "invalid", reason: "invalid", field: "title" };
      }
      const scope = normalizeScope(input.scopeCountry, input.scopeRegion);
      if (scope.status !== "ok") {
        return scope;
      }
      try {
        const created = await prisma.customerFormVersion.create({
          data: {
            formKey: input.formKey ?? `form-${randomBytes(4).toString("hex")}`,
            versionNumber: 1,
            title,
            scopeCountry: scope.value.country,
            scopeRegion: scope.value.region,
            intakeRole: input.intakeRole,
            demonstration: input.demonstration === true,
            createdById: input.actorUserId,
            fields: { create: fields.value },
            documents: { create: documents.value.map(documentRow) },
            countries: scope.value.country ? { create: [{ countryCode: scope.value.country }] } : undefined,
          },
          include: versionInclude,
        });
        return { status: "ok", value: presentForm(created, {}) };
      } catch (error) {
        const mapped = reasonFrom(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async updateDraft(input) {
      if (!(await isPlatformAdmin(input.actorUserId))) {
        return { status: "forbidden" };
      }
      const fields = normalizeFields(input.fields);
      if (fields.status !== "ok") {
        return fields;
      }
      const documents = normalizeDocuments(input.documents);
      if (documents.status !== "ok") {
        return documents;
      }
      const title = input.title === undefined ? undefined : cleanLine(input.title, 120);
      if (input.title !== undefined && !title) {
        return { status: "invalid", reason: "invalid", field: "title" };
      }
      const assigned = normalizeCountries(input.countries);
      if (assigned.status !== "ok") {
        return assigned;
      }
      try {
        return await prisma.$transaction(async (tx) => {
          const current = await tx.customerFormVersion.findUnique({ where: { id: input.formId } });
          if (!current) {
            return { status: "not_found" as const };
          }
          if (current.status !== "DRAFT" && current.status !== "PUBLISHED") {
            return { status: "conflict" as const, reason: "immutable" };
          }
          if (assigned.value) {
            const clash = await assignmentClash(tx, current, assigned.value);
            if (clash) {
              return clash;
            }
          }
          await tx.customerFormField.deleteMany({ where: { formVersionId: current.id } });
          await tx.customerFormDocumentRequirement.deleteMany({ where: { formVersionId: current.id } });
          if (assigned.value) {
            await tx.customerFormCountry.deleteMany({ where: { formVersionId: current.id } });
            if (assigned.value.length > 0) {
              await tx.customerFormCountry.createMany({
                data: assigned.value.map((countryCode) => ({ formVersionId: current.id, countryCode })),
              });
            }
          }
          const updated = await tx.customerFormVersion.update({
            where: { id: current.id },
            data: {
              title: title ?? undefined,
              ...(assigned.value && current.status === "DRAFT"
                ? { scopeCountry: assigned.value.length === 1 ? assigned.value[0] : null, scopeRegion: null }
                : {}),
              fields: { create: fields.value },
              documents: { create: documents.value.map(documentRow) },
            },
            include: versionInclude,
          });
          return { status: "ok" as const, value: presentForm(updated, {}) };
        });
      } catch (error) {
        const mapped = reasonFrom(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async revise(input) {
      if (!(await isPlatformAdmin(input.actorUserId))) {
        return { status: "forbidden" };
      }
      const source = await loadVersion(input.formId);
      if (!source) {
        return { status: "not_found" };
      }
      const open = await prisma.customerFormVersion.findFirst({
        where: { formKey: source.formKey, status: "DRAFT" },
        include: versionInclude,
      });
      if (open) {
        return { status: "ok", value: presentForm(open, {}) };
      }
      if (source.status !== "PUBLISHED") {
        return { status: "conflict", reason: "immutable" };
      }
      const max = await prisma.customerFormVersion.aggregate({
        where: { formKey: source.formKey },
        _max: { versionNumber: true },
      });
      const created = await prisma.customerFormVersion.create({
        data: {
          formKey: source.formKey,
          versionNumber: (max._max.versionNumber ?? source.versionNumber) + 1,
          title: source.title,
          scopeCountry: source.scopeCountry,
          scopeRegion: source.scopeRegion,
          intakeRole: source.intakeRole,
          demonstration: source.demonstration,
          createdById: input.actorUserId,
          supersedesId: source.id,
          fields: {
            create: source.fields.map((field) => ({
              fieldKey: field.fieldKey,
              label: field.label,
              requirement: field.requirement,
              sortOrder: field.sortOrder,
              conditionField: field.conditionField,
              conditionEquals: field.conditionEquals,
            })),
          },
          documents: {
            create: source.documents.map((document) => documentRow({
              documentType: document.documentType,
              requirement: document.requirement === "REQUIRED" ? "REQUIRED" : "OPTIONAL",
              sides: document.sides === "FRONT_AND_BACK" ? "FRONT_AND_BACK" : "FRONT",
            })),
          },
          countries: {
            create: source.countries.map((country) => ({ countryCode: country.countryCode.trim() })),
          },
        },
        include: versionInclude,
      });
      return { status: "ok", value: presentForm(created, {}) };
    },

    async publish(input) {
      if (!(await isPlatformAdmin(input.actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await loadVersion(input.formId);
      if (!current) {
        return { status: "not_found" };
      }
      if (current.createdById === input.actorUserId) {
        return { status: "forbidden" };
      }
      if (current.status !== "DRAFT") {
        return { status: "conflict", reason: "immutable" };
      }
      const joined = current.countries
        .map((country) => country.countryCode.trim().toUpperCase())
        .filter((code) => /^[A-Z]{2}$/.test(code));
      const single = current.scopeCountry?.trim().toUpperCase() ?? "";
      const codes = joined.length > 0 ? joined : /^[A-Z]{2}$/.test(single) ? [single] : [];
      const clash = await assignmentClash(prisma, current, codes);
      if (clash) {
        return clash;
      }
      const fields = normalizeFields(current.fields);
      if (fields.status !== "ok") {
        return fields;
      }
      try {
        const published = await prisma.$transaction(async (tx) => {
          const updated = await tx.customerFormVersion.update({
            where: { id: current.id },
            data: { status: "PUBLISHED", publishedById: input.actorUserId, publishedAt: new Date() },
            include: versionInclude,
          });
          await tx.auditEvent.create({
            data: {
              actorUserId: input.actorUserId,
              action: "customer_form_publish",
              entityType: "customer_form_version",
              entityId: updated.id,
              metadata: {
                formKey: updated.formKey,
                versionNumber: updated.versionNumber,
                scopeCountry: updated.scopeCountry,
                scopeRegion: updated.scopeRegion,
                intakeRole: updated.intakeRole,
              },
            },
          });
          return updated;
        });
        return { status: "ok", value: presentForm(published, {}) };
      } catch (error) {
        const mapped = reasonFrom(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async ensureDemonstrations(actorUserId) {
      if (!(await isPlatformAdmin(actorUserId))) {
        return { status: "forbidden" };
      }
      const specs = [usaDemo(), kenyaDemo()];
      const views: FormView[] = [];
      for (const spec of specs) {
        const existing = await prisma.customerFormVersion.findFirst({
          where: { formKey: spec.formKey },
          orderBy: { versionNumber: "desc" },
          include: versionInclude,
        });
        if (existing) {
          views.push(presentForm(existing, {}));
          continue;
        }
        const created = await this.create({ actorUserId, ...spec });
        if (created.status !== "ok") {
          return created;
        }
        views.push(created.value);
      }
      return { status: "ok", value: views };
    },

    async previewIntake(input) {
      const serving = await loadServingOutlet(prisma, input.actorUserId, input.membershipId);
      if (!serving) {
        return { status: "forbidden" };
      }
      const resolved = await resolveOutletSenderForm(prisma, serving.mainAgentId, serving.outletCountry);
      if (resolved.status !== "ok") {
        return {
          status: "ok",
          value: {
            available: false,
            outletName: serving.outletName,
            outletCountry: serving.outletCountry,
            senderCountry: serving.senderCountry,
            formVersionId: null,
            title: null,
            fields: [],
            documents: [],
            message:
              resolved.reason === "ambiguous_rule"
                ? "More than one published sender form matches this outlet. Ask a platform administrator to remove the overlap."
                : "No published sender form is available for this outlet. Ask a platform administrator to publish a default sender form.",
          },
        };
      }
      const view = presentForm(resolved.value, {});
      return {
        status: "ok",
        value: {
          available: true,
          outletName: serving.outletName,
          outletCountry: serving.outletCountry,
          senderCountry: serving.senderCountry,
          formVersionId: view.id,
          title: view.title,
          fields: view.fields,
          documents: view.documents,
          message: null,
        },
      };
    },

    async startIntake(input) {
      const serving = await loadServingOutlet(prisma, input.actorUserId, input.membershipId);
      if (!serving) {
        return { status: "forbidden" };
      }
      const resolved = await resolveOutletSenderForm(prisma, serving.mainAgentId, serving.outletCountry);
      if (resolved.status !== "ok") {
        return { status: "conflict", reason: resolved.reason };
      }
      const intakeRole = input.intakeRole === "RECEIVER" ? "RECEIVER" : "SENDER";
      const whatsapp = input.capture === "whatsapp";
      if (intakeRole === "RECEIVER" && whatsapp) {
        return { status: "invalid", reason: "invalid", field: "capture" };
      }
      if (whatsapp && input.consent !== true) {
        return { status: "invalid", reason: "consent_required", field: "consent" };
      }
      const requestedCountry = input.residenceCountry?.trim().toUpperCase() || null;
      const residenceCountry = intakeRole === "SENDER" ? serving.senderCountry : requestedCountry;
      const residenceRegion = input.residenceRegion?.trim() || null;
      if (intakeRole === "SENDER" && !residenceCountry) {
        return { status: "invalid", reason: "field_required", field: "residenceCountry" };
      }
      if (residenceCountry && !/^[A-Z]{2}$/.test(residenceCountry)) {
        return { status: "invalid", reason: "invalid", field: "residenceCountry" };
      }
      if (residenceRegion && residenceRegion.length > 80) {
        return { status: "invalid", reason: "invalid", field: "residenceRegion" };
      }
      const whatsappE164 = whatsapp ? input.whatsappE164?.trim() ?? "" : null;
      if (whatsapp && !/^\+[1-9][0-9]{1,14}$/.test(whatsappE164 ?? "")) {
        return { status: "invalid", reason: "invalid", field: "whatsappE164" };
      }
      if (input.remittanceId) {
        const draft = await prisma.remittance.findFirst({
          where: {
            id: input.remittanceId,
            mainAgentId: serving.mainAgentId,
            actorUserId: input.actorUserId,
            status: "DRAFT",
          },
          select: { id: true },
        });
        if (!draft) {
          return { status: "not_found" };
        }
      }
      const created = await prisma.customerIntakeSession.create({
        data: {
          mainAgentId: serving.mainAgentId,
          subAgentId: serving.subAgentId,
          membershipId: serving.id,
          intakeRole,
          residenceCountry,
          residenceRegion,
          outletCountry: serving.outletCountry,
          formVersionId: resolved.value.id,
          status: "DRAFT",
          captureMode: whatsapp ? "WHATSAPP" : "DEVICE",
          operatorStatus: whatsapp ? "NOT_SENT" : "IN_PROGRESS",
          whatsappE164: whatsapp ? whatsappE164 : null,
          whatsappConsentAt: whatsapp ? new Date() : null,
          remittanceId: input.remittanceId ?? null,
          createdById: input.actorUserId,
        },
        include: intakeInclude,
      });
      const outlet = await loadServingOutlet(prisma, input.actorUserId, input.membershipId);
      return {
        status: "ok",
        value: {
          ...presentIntake(created),
          outletName: outlet?.outletName ?? serving.outletName,
          outletCountry: created.outletCountry,
        },
      };
    },

    async readIntake(input) {
      const session = await loadOwnedIntake(prisma, input);
      if (!session) {
        return { status: "not_found" };
      }
      const outlet = await loadServingOutlet(prisma, input.actorUserId, input.membershipId);
      return {
        status: "ok",
        value: {
          ...presentIntake(session),
          outletName: outlet?.outletName ?? null,
          outletCountry: session.outletCountry,
        },
      };
    },

    async saveIntake(input) {
      return writeIntake(prisma, input, false);
    },

    async submitIntake(input) {
      const saved = await writeIntake(prisma, input, true);
      if (saved.status !== "ok") {
        return saved;
      }
      return {
        status: "ok",
        value: {
          intakeId: saved.value.id,
          formVersionId: saved.value.formVersionId,
          customerId: saved.value.customerId ?? "",
          firstName: saved.value.firstName ?? "",
          middleName: saved.value.middleName,
          lastName: saved.value.lastName ?? "",
          residenceCountry: saved.value.residenceCountry,
          residenceRegion: saved.value.residenceRegion,
          nationality: saved.value.answers.nationality ?? null,
          employmentStatus: saved.value.answers.employment_status ?? null,
          employerName: saved.value.answers.employer_name ?? null,
        },
      };
    },

    async recordLegalName(input) {
      const legalName = personName(input.legalName);
      if (!legalName) {
        return { status: "invalid", reason: "invalid", field: "legalName" };
      }
      try {
        const rows = await prisma.$queryRaw<Array<{ result: { id: string; singleNameReview: boolean; recordedLegalName: string } | string }>>`
          SELECT app.document_record_legal_name(
            ${input.actorUserId}::uuid,
            ${input.customerId}::uuid,
            ${input.documentId}::uuid,
            ${legalName}
          ) AS result
        `;
        const value = rows[0]?.result;
        if (!value) {
          return { status: "invalid", reason: "invalid" };
        }
        const parsed = typeof value === "string"
          ? (JSON.parse(value) as { id: string; singleNameReview: boolean; recordedLegalName: string })
          : value;
        return { status: "ok", value: parsed };
      } catch (error) {
        const text = error instanceof Error ? error.message : "";
        if (text.includes("not_found") || text.includes("02000")) {
          return { status: "not_found" };
        }
        if (text.includes("invalid")) {
          return { status: "invalid", reason: "invalid", field: "legalName" };
        }
        throw error;
      }
    },
  };
}

const intakeInclude = {
  answers: true,
  formVersion: { include: versionInclude },
} as const;

type IntakeRow = Prisma.CustomerIntakeSessionGetPayload<{ include: typeof intakeInclude }>;

async function receiverPlaceListed(
  tx: Prisma.TransactionClient,
  country: string | null,
  city: string | null,
): Promise<"ok" | "country" | "city"> {
  const code = country?.trim().toUpperCase() ?? "";
  const name = city?.trim() ?? "";
  if (!/^[A-Z]{2}$/.test(code)) {
    return "country";
  }
  const countries = await tx.$queryRaw<Array<{ code: string }>>`
    SELECT code FROM app.country_catalog WHERE btrim(code) = ${code} LIMIT 1
  `;
  if (!countries[0]) {
    return "country";
  }
  if (!name) {
    return "city";
  }
  const cities = await tx.$queryRaw<Array<{ name: string }>>`
    SELECT name FROM app.city_catalog
    WHERE btrim(country_code) = ${code} AND btrim(name) = ${name}
    LIMIT 1
  `;
  return cities[0] ? "ok" : "city";
}

function normalizeCountry(value: string | null): { status: "ok"; value: string | null } | { status: "invalid" } {
  const code = value?.trim().toUpperCase() ?? "";
  if (!code) {
    return { status: "ok", value: null };
  }
  return /^[A-Z]{2}$/.test(code) ? { status: "ok", value: code } : { status: "invalid" };
}

export async function writeIntake(
  prisma: PrismaClient,
  input: IntakeWrite,
  submit: boolean,
): Promise<FormResult<IntakeView>> {
  try {
    return await prisma.$transaction(async (tx) => {
      const session = await loadOwnedIntake(tx, input);
      if (!session) {
        return { status: "not_found" };
      }
      if (session.status !== "DRAFT" || ["CANCELLED", "EXPIRED", "SUBMITTED", "APPROVED", "REJECTED"].includes(session.operatorStatus)) {
        return { status: "conflict", reason: "immutable" };
      }
      const fields = session.formVersion.fields;
      const requested = input.answers ?? Object.fromEntries(session.answers.map((answer) => [answer.fieldKey, answer.valueText]));
      const prepared = prepareAnswers(fields, requested);
      if (prepared.status !== "ok") {
        return prepared;
      }
      const names = prepareNames(fields, {
        firstName: input.firstName === undefined ? session.firstName : input.firstName,
        middleName: input.middleName === undefined ? session.middleName : input.middleName,
        lastName: input.lastName === undefined ? session.lastName : input.lastName,
        mobile: input.mobile === undefined ? session.pendingE164 : input.mobile,
      });
      if (names.status !== "ok") {
        return names;
      }
      const serving = session.intakeRole === "SENDER"
        ? await loadServingOutlet(tx, input.actorUserId, input.membershipId)
        : null;
      const country = session.intakeRole === "SENDER"
        ? { status: "ok" as const, value: serving?.senderCountry ?? null }
        : input.residenceCountry === undefined
          ? { status: "keep" as const }
          : normalizeCountry(input.residenceCountry);
      if (country.status === "invalid") {
        return { status: "invalid", reason: "invalid", field: "residenceCountry" };
      }
      const residenceCountry = country.status === "keep" ? session.residenceCountry : country.value;
      const residenceRegion = input.residenceRegion === undefined
        ? session.residenceRegion
        : input.residenceRegion?.trim() || null;
      if (residenceRegion && residenceRegion.length > 80) {
        return { status: "invalid", reason: "invalid", field: "residenceRegion" };
      }
      if (submit && !residenceCountry) {
        return { status: "invalid", reason: "field_required", field: "residenceCountry" };
      }
      if (submit) {
        const employmentRecorded = prepared.value.some((answer) => answer.fieldKey === "employment_status" || answer.fieldKey === "employer_name");
        const checkedFields = session.intakeRole === "RECEIVER" && !employmentRecorded
          ? fields.filter((field) => field.fieldKey !== "employment_status" && field.fieldKey !== "employer_name")
          : fields;
        const missing = missingRequired(checkedFields, names.value, prepared.value);
        if (missing) {
          return { status: "invalid", reason: "field_required", field: missing };
        }
        const requiredDocuments = session.intakeRole === "RECEIVER"
          ? []
          : session.formVersion.documents.filter((document) => document.requirement === "REQUIRED");
        if (requiredDocuments.length > 0) {
          const captures = await tx.intakeDocumentCapture.findMany({ where: { intakeSessionId: session.id } });
          const acceptable = new Set(["ACCEPTED", "UNSUPPORTED", "FAILED"]);
          for (const document of requiredDocuments) {
            const front = captures.find((capture) => capture.documentType === document.documentType && capture.side === "FRONT" && acceptable.has(capture.quality));
            const back = captures.find((capture) => capture.documentType === document.documentType && capture.side === "BACK" && acceptable.has(capture.quality));
            if (!front || (document.sides === "FRONT_AND_BACK" && !back)) {
              return { status: "invalid", reason: "document_required", field: document.documentType };
            }
          }
        }
        if (session.intakeRole === "RECEIVER") {
          const place = await receiverPlaceListed(tx, residenceCountry, residenceRegion);
          if (place !== "ok") {
            return {
              status: "invalid",
              reason: place === "country" ? "invalid" : "field_required",
              field: place === "country" ? "residenceCountry" : "residenceRegion",
            };
          }
        }
      }
      await tx.customerIntakeAnswer.deleteMany({ where: { intakeSessionId: session.id } });
      if (prepared.value.length > 0) {
        await tx.customerIntakeAnswer.createMany({
          data: prepared.value.map((answer) => ({
            intakeSessionId: session.id,
            fieldKey: answer.fieldKey,
            valueText: answer.valueText,
          })),
        });
      }
      await tx.customerIntakeSession.update({
        where: { id: session.id },
        data: {
          firstName: names.value.firstName,
          middleName: names.value.middleName,
          lastName: names.value.lastName,
          pendingE164: names.value.mobile,
          residenceCountry,
          residenceRegion,
          status: "DRAFT",
          operatorStatus: submit ? "SUBMITTED" : input.markInProgress ? "IN_PROGRESS" : undefined,
        },
      });
      const stored = await tx.customerIntakeSession.findUnique({
        where: { id: session.id },
        include: intakeInclude,
      });
      if (!stored) {
        return { status: "not_found" };
      }
      return { status: "ok", value: presentIntake(stored) };
    });
  } catch (error) {
    const mapped = reasonFrom(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

export async function customerFromIntake(
  prisma: PrismaClient,
  intakeId: string,
  actorUserId: string,
  existingCustomerId: string | null,
): Promise<{ customerId: string; customerReference: string; created: boolean }> {
  return prisma.$transaction(async (tx) => {
  const session = await tx.customerIntakeSession.findUnique({
    where: { id: intakeId },
    include: { answers: true },
  });
  if (!session || !session.firstName || !session.lastName) {
    throw new Error("invalid");
  }
  if (session.customerId) {
    const existing = await tx.customer.findUnique({ where: { id: session.customerId }, select: { id: true, customerReference: true } });
    if (!existing) {
      throw new Error("not_found");
    }
    return { customerId: existing.id, customerReference: existing.customerReference, created: false };
  }
  if (!existingCustomerId && !session.residenceCountry?.trim()) {
    throw new Error("residence_country_required");
  }
  const customerId = existingCustomerId ?? await insertCustomer(tx, {
    mainAgentId: session.mainAgentId,
    givenName: session.firstName,
    middleName: session.middleName,
    familyName: session.lastName,
    residenceCountry: session.residenceCountry,
    residenceRegion: session.residenceRegion,
    ...identityFrom(session.answers, session.residenceRegion),
  });
  if (!existingCustomerId && session.pendingE164) {
    const owner = await tx.customerMobileAssignment.findFirst({
      where: { mainAgentId: session.mainAgentId, e164: session.pendingE164, endedAt: null },
      select: { id: true },
    });
    if (!owner) {
      await tx.customerMobileAssignment.create({
        data: {
          mainAgentId: session.mainAgentId,
          customerId,
          e164: session.pendingE164,
          assignedAt: new Date(),
          isActiveContact: true,
          actorUserId,
        },
      });
    }
  }
  const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { customerReference: true } });
  await tx.customerIntakeSession.update({
    where: { id: session.id },
    data: {
      customerId,
      status: "SUBMITTED",
      operatorStatus: "APPROVED",
      submittedAt: session.submittedAt ?? new Date(),
    },
  });
  return { customerId, customerReference: customer?.customerReference ?? "", created: existingCustomerId === null };
  });
}

async function insertCustomer(
  tx: PrismaClient | Prisma.TransactionClient,
  input: {
    mainAgentId: string;
    givenName: string;
    middleName: string | null;
    familyName: string;
    residenceCountry: string | null;
    residenceRegion: string | null;
    dateOfBirth: Date | null;
    nationality: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    postalCode: string | null;
    occupation: string | null;
    employmentStatus: string | null;
    employerName: string | null;
  },
): Promise<string> {
  if (!input.residenceCountry || !/^[A-Z]{2}$/.test(input.residenceCountry)) {
    throw new Error("residence_country_required");
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = await tx.customer.create({
        data: {
          mainAgentId: input.mainAgentId,
          customerReference: `CUS-${randomBytes(4).toString("hex").toUpperCase()}`,
          givenName: input.givenName,
          middleName: input.middleName,
          familyName: input.familyName,
          dateOfBirth: input.dateOfBirth,
          residenceCountry: input.residenceCountry,
          residenceRegion: input.residenceRegion,
          nationality: input.nationality,
          addressLine1: input.addressLine1,
          addressLine2: input.addressLine2,
          locality: input.locality,
          postalCode: input.postalCode,
          occupation: input.occupation,
          employmentStatus: input.employmentStatus,
          employerName: input.employerName,
        },
        select: { id: true },
      });
      return created.id;
    } catch (error) {
      const target = error instanceof Prisma.PrismaClientKnownRequestError ? JSON.stringify(error.meta ?? {}) : "";
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && target.includes("customer_reference")) {
        continue;
      }
      throw error;
    }
  }
  throw new Error("customer reference was not allocated");
}

function identityFrom(answers: Array<{ fieldKey: string; valueText: string }>, city: string | null = null): {
  dateOfBirth: Date | null;
  nationality: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  postalCode: string | null;
  occupation: string | null;
  employmentStatus: string | null;
  employerName: string | null;
} {
  const byKey = new Map(answers.map((answer) => [answer.fieldKey, answer.valueText]));
  const address = byKey.has("residential_address") ? JSON.parse(byKey.get("residential_address") ?? "{}") as {
    line1?: string;
    line2?: string | null;
    locality?: string | null;
    postalCode?: string | null;
  } : {};
  const date = byKey.get("date_of_birth");
  return {
    dateOfBirth: date ? new Date(`${date}T00:00:00.000Z`) : null,
    nationality: byKey.get("nationality") ?? null,
    addressLine1: address.line1 ?? null,
    addressLine2: address.line2 ?? null,
    locality: address.locality?.trim() || city?.trim() || null,
    postalCode: address.postalCode ?? null,
    occupation: byKey.get("occupation") ?? null,
    employmentStatus: byKey.get("employment_status") ?? null,
    employerName: byKey.get("employer_name") ?? null,
  };
}

async function resolveOutletSenderForm(
  prisma: PrismaClient | Prisma.TransactionClient,
  tenantId: string,
  outletCountry: string | null,
): Promise<{ status: "ok"; value: VersionRow } | { status: "conflict"; reason: "no_approved_form" | "ambiguous_rule" }> {
  const rows = await prisma.customerFormVersion.findMany({
    where: {
      status: "PUBLISHED",
      intakeRole: "SENDER",
      OR: [{ mainAgentId: null }, { mainAgentId: tenantId }],
    },
    include: versionInclude,
  });
  const chosen = selectPublishedSenderForm(
    rows.map((row) => ({
      id: row.id,
      formKey: row.formKey,
      versionNumber: row.versionNumber,
      scopeCountry: row.scopeCountry,
      scopeRegion: row.scopeRegion,
      countries: row.countries.map((country) => country.countryCode.trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)),
      mainAgentId: row.mainAgentId,
      intakeRole: row.intakeRole,
      status: row.status,
    })),
    tenantId,
    outletCountry,
  );
  if (chosen.status !== "ok") {
    return chosen;
  }
  const match = rows.find((row) => row.id === chosen.id);
  return match ? { status: "ok", value: match } : { status: "conflict", reason: "no_approved_form" };
}

async function loadServingOutlet(
  prisma: PrismaClient | Prisma.TransactionClient,
  actorUserId: string,
  membershipId: string,
): Promise<{
  id: string;
  mainAgentId: string;
  subAgentId: string;
  outletName: string;
  outletCountry: string | null;
  senderCountry: string | null;
} | null> {
  const membership = await prisma.membership.findFirst({
    where: {
      id: membershipId,
      appUserId: actorUserId,
      role: { in: ["OPERATOR", "BRANCH_ADMIN", "SUB_AGENT_ADMIN", "MAIN_ADMIN", "MAIN_AGENT_ADMIN"] },
      deactivatedAt: null,
      appUser: { is: { disabledAt: null } },
      mainAgent: { is: { deactivatedAt: null } },
      subAgent: { is: { deactivatedAt: null } },
    },
    select: {
      id: true,
      role: true,
      mainAgentId: true,
      subAgentId: true,
      subAgent: { select: { name: true, countryCode: true } },
      mainAgent: { select: { name: true, countryCode: true, operatingCountry: true } },
    },
  });
  if (!membership) {
    return null;
  }
  const workspace = servingWorkspace(membership.role);
  return {
    id: membership.id,
    mainAgentId: membership.mainAgentId,
    subAgentId: membership.subAgentId,
    outletName: workspace === "branch" ? membership.subAgent.name : membership.mainAgent.name,
    outletCountry: outletOperatingCountry({
      workspace,
      branchCountry: membership.subAgent.countryCode,
      mainOperatingCountry: membership.mainAgent.operatingCountry,
    }),
    senderCountry: senderResidenceCountry({
      branchCountry: membership.subAgent.countryCode,
      mainCountry: membership.mainAgent.countryCode,
      mainOperatingCountry: membership.mainAgent.operatingCountry,
    }),
  };
}

async function loadOperator(
  prisma: PrismaClient | Prisma.TransactionClient,
  actorUserId: string,
  membershipId: string,
): Promise<{ id: string; mainAgentId: string; subAgentId: string } | null> {
  return prisma.membership.findFirst({
    where: {
      id: membershipId,
      appUserId: actorUserId,
      role: "OPERATOR",
      deactivatedAt: null,
      appUser: { is: { disabledAt: null } },
      mainAgent: { is: { deactivatedAt: null } },
      subAgent: { is: { deactivatedAt: null } },
    },
    select: { id: true, mainAgentId: true, subAgentId: true },
  });
}

async function loadOwnedIntake(
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { actorUserId: string; membershipId: string; intakeId: string },
): Promise<IntakeRow | null> {
  const serving = await loadServingOutlet(prisma, input.actorUserId, input.membershipId);
  if (!serving) {
    return null;
  }
  return prisma.customerIntakeSession.findFirst({
    where: { id: input.intakeId, membershipId: serving.id, createdById: input.actorUserId },
    include: intakeInclude,
  });
}

function presentForm(row: VersionRow, answers: Record<string, string>): FormView {
  return {
    id: row.id,
    formKey: row.formKey,
    versionNumber: row.versionNumber,
    title: row.title,
    status: row.status,
    scopeCountry: row.scopeCountry?.trim() ?? null,
    scopeRegion: row.scopeRegion,
    countries: [...new Set(row.countries.map((country) => country.countryCode.trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))].sort(),
    intakeRole: row.intakeRole,
    demonstration: row.demonstration,
    createdById: row.createdById,
    publishedById: row.publishedById,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    fields: row.fields.map((field) => ({
      ...field,
      effectiveRequirement: effect(field, answers),
    })),
    documents: row.documents.map((document) => ({
      documentType: document.documentType,
      requirement: document.requirement === "REQUIRED" ? "REQUIRED" : "OPTIONAL",
      sides: document.sides === "FRONT_AND_BACK" ? "FRONT_AND_BACK" as const : "FRONT" as const,
    })),
  };
}

function presentIntake(row: IntakeRow): IntakeView {
  const answers = Object.fromEntries(row.answers.map((answer) => [answer.fieldKey, answer.valueText]));
  return {
    id: row.id,
    status: row.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT",
    formVersionId: row.formVersionId,
    versionNumber: row.formVersion.versionNumber,
    formKey: row.formVersion.formKey,
    residenceCountry: row.residenceCountry?.trim() ?? null,
    outletCountry: row.outletCountry?.trim() ?? null,
    outletName: null,
    documents: presentForm(row.formVersion, answers).documents,
    residenceRegion: row.residenceRegion,
    intakeRole: row.intakeRole,
    firstName: row.firstName,
    middleName: row.middleName,
    lastName: row.lastName,
    mobile: row.pendingE164,
    answers,
    fields: presentForm(row.formVersion, answers).fields,
    customerId: row.customerId,
    captureMode: row.captureMode === "WHATSAPP" ? "WHATSAPP" : "DEVICE",
    operatorStatus: row.status === "SUBMITTED" ? "SUBMITTED" : row.operatorStatus,
    deliveryStatus: row.providerDeliveryStatus,
  };
}

function effect(
  field: { requirement: Requirement; conditionField: string | null; conditionEquals: string | null },
  answers: Record<string, string>,
): Effect {
  if (field.requirement === "HIDDEN") {
    return "hidden";
  }
  if (field.requirement === "OPTIONAL") {
    return "optional";
  }
  if (field.requirement === "REQUIRED") {
    return "required";
  }
  return answers[field.conditionField ?? ""] === field.conditionEquals ? "required" : "hidden";
}

function normalizeFields(fields: FieldInput[]): FormResult<Array<{
  fieldKey: string;
  label: string;
  requirement: Requirement;
  sortOrder: number;
  conditionField: string | null;
  conditionEquals: string | null;
}>> {
  if (fields.length !== catalog.length) {
    return { status: "invalid", reason: "invalid", field: "fields" };
  }
  const seen = new Set<string>();
  const normalized = fields.map((field, index) => {
    if (!catalog.includes(field.fieldKey as CatalogKey) || seen.has(field.fieldKey)) {
      return null;
    }
    seen.add(field.fieldKey);
    const label = cleanLine(field.label, 80);
    if (!label) {
      return null;
    }
    const conditional = field.requirement === "CONDITIONAL";
    const conditionField = conditional ? field.conditionField ?? null : null;
    const conditionEquals = conditional ? field.conditionEquals ?? null : null;
    if (conditional && (conditionField !== "employment_status" || !employmentStatuses.includes(conditionEquals as (typeof employmentStatuses)[number]))) {
      return null;
    }
    if ((field.fieldKey === "first_name" || field.fieldKey === "last_name") && field.requirement !== "REQUIRED") {
      return null;
    }
    if (!["REQUIRED", "OPTIONAL", "HIDDEN", "CONDITIONAL"].includes(field.requirement)) {
      return null;
    }
    return {
      fieldKey: field.fieldKey,
      label,
      requirement: field.requirement,
      sortOrder: index + 1,
      conditionField,
      conditionEquals,
    };
  });
  if (normalized.some((field) => field === null) || seen.size !== catalog.length) {
    return { status: "invalid", reason: "invalid", field: "fields" };
  }
  return { status: "ok", value: normalized.filter((field) => field !== null) };
}

function documentRow(document: { documentType: (typeof documentTypes)[number]; requirement: "REQUIRED" | "OPTIONAL"; sides: "FRONT" | "FRONT_AND_BACK" }) {
  return document;
}

function normalizeDocuments(documents: DocumentInput[]): FormResult<Array<{ documentType: (typeof documentTypes)[number]; requirement: "REQUIRED" | "OPTIONAL"; sides: "FRONT" | "FRONT_AND_BACK" }>> {
  const seen = new Set<string>();
  const normalized = documents.map((document) => {
    if (!documentTypes.includes(document.documentType as (typeof documentTypes)[number]) || seen.has(document.documentType)) {
      return null;
    }
    if (document.requirement !== "REQUIRED" && document.requirement !== "OPTIONAL") {
      return null;
    }
    seen.add(document.documentType);
    return {
      documentType: document.documentType as (typeof documentTypes)[number],
      requirement: document.requirement,
      sides: document.sides === "FRONT_AND_BACK" ? "FRONT_AND_BACK" as const : "FRONT" as const,
    };
  });
  if (normalized.some((document) => document === null)) {
    return { status: "invalid", reason: "invalid", field: "documents" };
  }
  return { status: "ok", value: normalized.filter((document) => document !== null) };
}

function normalizeScope(
  country: string | null,
  region: string | null,
): FormResult<{ country: string | null; region: string | null }> {
  const scopeCountry = country?.trim().toUpperCase() || null;
  const scopeRegion = region?.trim() || null;
  if (scopeCountry && !/^[A-Z]{2}$/.test(scopeCountry)) {
    return { status: "invalid", reason: "invalid", field: "scopeCountry" };
  }
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
  if (scopeRegion && (!scopeCountry || scopeRegion.length > 80 || /[\u0000-\u001f]/.test(scopeRegion))) {
    return { status: "invalid", reason: "invalid", field: "scopeRegion" };
  }
  return { status: "ok", value: { country: scopeCountry, region: scopeRegion } };
}

function normalizeCountries(countries: string[] | undefined): FormResult<string[] | undefined> {
  if (countries === undefined) {
    return { status: "ok", value: undefined };
  }
  const unique = [...new Set(countries.map((code) => code.trim().toUpperCase()))];
  if (unique.length > 80 || unique.some((code) => !/^[A-Z]{2}$/.test(code))) {
    return { status: "invalid", reason: "invalid", field: "countries" };
  }
  return { status: "ok", value: unique.sort() };
}

async function assignmentClash(
  prisma: PrismaClient | Prisma.TransactionClient,
  current: { id: string; intakeRole: "SENDER" | "RECEIVER"; mainAgentId: string | null },
  countries: string[],
): Promise<FormResult<never> | null> {
  const others = await prisma.customerFormVersion.findMany({
    where: {
      id: { not: current.id },
      status: "PUBLISHED",
      intakeRole: current.intakeRole,
      mainAgentId: current.mainAgentId,
      scopeRegion: null,
    },
    select: { countries: { select: { countryCode: true } } },
  });
  const listed = others.map((row) => row.countries
    .map((country) => country.countryCode.trim().toUpperCase())
    .filter((code) => /^[A-Z]{2}$/.test(code)));
  if (countries.length === 0) {
    if (listed.some((codes) => codes.length === 0)) {
      return { status: "conflict", reason: "default_assigned" };
    }
    return null;
  }
  const taken = new Set(listed.flat());
  const overlap = countries.find((code) => taken.has(code));
  if (overlap) {
    return { status: "conflict", reason: "country_assigned", field: overlap };
  }
  return null;
}

function prepareNames(
  fields: VersionRow["fields"],
  input: { firstName: string | null; middleName: string | null; lastName: string | null; mobile: string | null },
): FormResult<{ firstName: string | null; middleName: string | null; lastName: string | null; mobile: string | null }> {
  const effects = new Map(fields.map((field) => [field.fieldKey, effect(field, {})]));
  const firstName = named(input.firstName);
  const lastName = named(input.lastName);
  if (input.firstName && !firstName) {
    return { status: "invalid", reason: "invalid", field: "first_name" };
  }
  if (input.lastName && !lastName) {
    return { status: "invalid", reason: "invalid", field: "last_name" };
  }
  let middleName = named(input.middleName);
  if (input.middleName && !middleName) {
    return { status: "invalid", reason: "invalid", field: "middle_name" };
  }
  if (effects.get("middle_name") === "hidden") {
    middleName = null;
  }
  let mobile = input.mobile?.trim() || null;
  if (mobile && !/^\+[1-9][0-9]{1,14}$/.test(mobile)) {
    return { status: "invalid", reason: "invalid", field: "mobile" };
  }
  if (effects.get("mobile") === "hidden") {
    mobile = null;
  }
  return { status: "ok", value: { firstName, middleName, lastName, mobile } };
}

function prepareAnswers(
  fields: VersionRow["fields"],
  answers: Record<string, string>,
): FormResult<Array<{ fieldKey: string; valueText: string }>> {
  const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
  const stored: Array<{ fieldKey: string; valueText: string }> = [];
  for (const [key, raw] of Object.entries(answers)) {
    if (!answerKeys.includes(key as (typeof answerKeys)[number])) {
      return { status: "invalid", reason: "unknown_field", field: key };
    }
    const field = byKey.get(key);
    if (!field || effect(field, answers) === "hidden") {
      continue;
    }
    const value = normalizeAnswer(key, raw);
    if (value.status !== "ok") {
      return value;
    }
    if (value.value) {
      stored.push({ fieldKey: key, valueText: value.value });
    }
  }
  return { status: "ok", value: stored };
}

function missingRequired(
  fields: VersionRow["fields"],
  names: { firstName: string | null; middleName: string | null; lastName: string | null; mobile: string | null },
  answers: Array<{ fieldKey: string; valueText: string }>,
): string | null {
  const present = new Set(answers.map((answer) => answer.fieldKey));
  const values: Record<string, string> = Object.fromEntries(answers.map((answer) => [answer.fieldKey, answer.valueText]));
  for (const field of fields) {
    const needed = effect(field, values);
    if (needed !== "required") {
      continue;
    }
    if (field.fieldKey === "first_name" && !names.firstName) {
      return "first_name";
    }
    if (field.fieldKey === "last_name" && !names.lastName) {
      return "last_name";
    }
    if (field.fieldKey === "middle_name" && !names.middleName) {
      return "middle_name";
    }
    if (field.fieldKey === "mobile" && !names.mobile) {
      return "mobile";
    }
    if (answerKeys.includes(field.fieldKey as (typeof answerKeys)[number]) && !present.has(field.fieldKey)) {
      return field.fieldKey;
    }
  }
  if (!names.firstName) {
    return "first_name";
  }
  if (!names.lastName) {
    return "last_name";
  }
  return null;
}

function normalizeAnswer(key: string, raw: string): FormResult<string | null> {
  const value = raw.normalize("NFC").trim();
  if (!value) {
    return { status: "ok", value: null };
  }
  if (key === "employment_status") {
    return employmentStatuses.includes(value as (typeof employmentStatuses)[number])
      ? { status: "ok", value }
      : { status: "invalid", reason: "invalid", field: key };
  }
  if (key === "date_of_birth") {
    return calendarDate(value) ? { status: "ok", value } : { status: "invalid", reason: "invalid", field: key };
  }
  if (key === "nationality") {
    const country = value.toUpperCase();
    return /^[A-Z]{2}$/.test(country) ? { status: "ok", value: country } : { status: "invalid", reason: "invalid", field: key };
  }
  if (key === "residential_address") {
    const address = parseAddress(value);
    return address ? { status: "ok", value: JSON.stringify(address) } : { status: "invalid", reason: "invalid", field: key };
  }
  if (key === "occupation" || key === "employer_name") {
    const line = cleanLine(value, key === "occupation" ? 80 : 120);
    return line ? { status: "ok", value: line } : { status: "invalid", reason: "invalid", field: key };
  }
  return { status: "invalid", reason: "unknown_field", field: key };
}

function parseAddress(raw: string): { line1: string; line2: string | null; locality: string | null; postalCode: string | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const body = parsed as Record<string, unknown>;
  const line1 = typeof body.line1 === "string" ? cleanLine(body.line1, 200) : null;
  if (!line1) {
    return null;
  }
  const line2 = typeof body.line2 === "string" && body.line2.trim() ? cleanLine(body.line2, 200) : null;
  const locality = typeof body.locality === "string" && body.locality.trim() ? cleanLine(body.locality, 120) : null;
  const postalCode = typeof body.postalCode === "string" && body.postalCode.trim() ? cleanLine(body.postalCode, 32) : null;
  if ((body.line2 && !line2 && String(body.line2).trim()) || (body.locality && !locality && String(body.locality).trim())) {
    return null;
  }
  return { line1, line2, locality, postalCode };
}

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year >= 1900 && date.getTime() <= Date.now();
}

function personName(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.normalize("NFC").trim();
  if (!trimmed || trimmed.length > 160 || !namePattern.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function named(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim() === "") {
    return null;
  }
  const trimmed = value.normalize("NFC").trim();
  if (trimmed.length > 80 || !namePattern.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function cleanLine(value: string, max: number): string | null {
  const trimmed = value.normalize("NFC").trim();
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function reasonFrom(error: unknown): FormResult<never> | undefined {
  const text = error instanceof Error ? error.message : "";
  if (text.includes("ambiguous")) {
    return { status: "conflict", reason: "ambiguous_rule" };
  }
  if (text.includes("immutable")) {
    return { status: "conflict", reason: "immutable" };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return { status: "conflict", reason: "conflict" };
  }
  return undefined;
}

function usaDemo(): {
  title: string;
  formKey: string;
  scopeCountry: string;
  scopeRegion: null;
  intakeRole: "SENDER";
  demonstration: true;
  fields: FieldInput[];
  documents: DocumentInput[];
} {
  return {
    title: "USA demonstration (sender)",
    formKey: "demo-usa-sender",
    scopeCountry: "US",
    scopeRegion: null,
    intakeRole: "SENDER",
    demonstration: true,
    fields: demoFields("usa"),
    documents: [{ documentType: "PASSPORT", requirement: "OPTIONAL" }],
  };
}

function kenyaDemo(): {
  title: string;
  formKey: string;
  scopeCountry: string;
  scopeRegion: null;
  intakeRole: "SENDER";
  demonstration: true;
  fields: FieldInput[];
  documents: DocumentInput[];
} {
  return {
    title: "Kenya demonstration (sender)",
    formKey: "demo-kenya-sender",
    scopeCountry: "KE",
    scopeRegion: null,
    intakeRole: "SENDER",
    demonstration: true,
    fields: demoFields("kenya"),
    documents: [{ documentType: "NATIONAL_ID", requirement: "OPTIONAL" }],
  };
}

function demoFields(kind: "usa" | "kenya"): FieldInput[] {
  const shared: FieldInput[] = [
    { fieldKey: "first_name", label: "First name", requirement: "REQUIRED" },
    { fieldKey: "middle_name", label: "Middle name", requirement: "OPTIONAL" },
    { fieldKey: "last_name", label: "Last name", requirement: "REQUIRED" },
    { fieldKey: "date_of_birth", label: "Date of birth", requirement: "OPTIONAL" },
    { fieldKey: "residential_address", label: "Residential address", requirement: "OPTIONAL" },
    { fieldKey: "nationality", label: "Nationality", requirement: "OPTIONAL" },
    { fieldKey: "occupation", label: "Occupation", requirement: "OPTIONAL" },
  ];
  if (kind === "usa") {
    return [
      ...shared,
      { fieldKey: "employment_status", label: "Employment status", requirement: "REQUIRED" },
      {
        fieldKey: "employer_name",
        label: "Place of work",
        requirement: "CONDITIONAL",
        conditionField: "employment_status",
        conditionEquals: "employed",
      },
      { fieldKey: "mobile", label: "Mobile number", requirement: "OPTIONAL" },
    ];
  }
  return [
    ...shared,
    { fieldKey: "employment_status", label: "Employment status", requirement: "OPTIONAL" },
    { fieldKey: "employer_name", label: "Place of work", requirement: "HIDDEN" },
    { fieldKey: "mobile", label: "Mobile number", requirement: "OPTIONAL" },
  ];
}
