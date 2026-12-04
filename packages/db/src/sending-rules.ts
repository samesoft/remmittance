import { excessBandsCover } from "@remit/contracts";
import { Prisma, PrismaClient } from "./generated/prisma/client";

const thresholdMeaning =
  "Exceeds means strictly greater than the effective amount. An amount exactly equal to the threshold passes that check. The calendar month is the local month in the tenant compliance timezone.";

type Mode = "INHERIT" | "SET_AMOUNT" | "NO_THRESHOLD";
type LimitMode = "NONE" | "SET_AMOUNT";

export type SendingResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "conflict"; reason: string }
  | { status: "invalid"; reason: string; field?: string };

export type ThresholdView = {
  regional: number | null;
  individual: number | null;
  effective: number | null;
  regionalMode: "SET_AMOUNT" | "NO_THRESHOLD" | "MISSING";
};

export type SendingRuleView = {
  id: string;
  mainAgentId: string;
  scopeCountry: string;
  scopeRegion: string | null;
  versionNumber: number;
  status: string;
  singleMode: Mode;
  singleAmountMinor: number | null;
  monthlyMode: Mode;
  monthlyAmountMinor: number | null;
  currencyCode: string;
  timezone: string;
  effectiveOn: string;
  exactLimitAction: "CONTINUE" | "REQUIRE_APPROVAL" | "BLOCK_AT_COUNTER";
  excessPolicy: "REVIEW_ANY_EXCESS" | "BLOCK_ANY_EXCESS" | "BANDS";
  jurisdictionBasis: "SENDER_RESIDENCE";
  bands: Array<{ fromExclusiveMinor: number; toInclusiveMinor: number | null; action: "REQUIRE_APPROVAL" | "BLOCK_AT_COUNTER" }>;
  exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW";
  preview: { single: ThresholdView; monthly: ThresholdView; thresholdMeaning: string };
};

export type SendingEvaluation = {
  customerId: string;
  policy: "regional" | "individual" | "missing";
  notice: string;
  release: "configured" | "blocked";
  reason: string | null;
  currencyCode: string | null;
  timezone: string | null;
  monthStart: string | null;
  exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW" | null;
  thresholdMeaning: string;
  single: ThresholdView;
  monthly: ThresholdView;
  drafts: Array<{
    id: string;
    createdById: string;
    singleAmountMinor: number | null;
    monthlyAmountMinor: number | null;
    reason: string;
    effectiveOn: string;
    expiresOn: string | null;
  }>;
};

type RuleRow = {
  id: string;
  scope_region: string | null;
  single_mode: Mode;
  single_amount_minor: bigint | null;
  monthly_mode: Mode;
  monthly_amount_minor: bigint | null;
  effective_on: string;
};

type DraftInput = {
  actorUserId: string;
  mainAgentId?: string;
  scopeCountry: string;
  scopeRegion: string | null;
  singleMode: Mode;
  singleAmountMinor: number | null;
  monthlyMode: Mode;
  monthlyAmountMinor: number | null;
  currencyCode: string;
  timezone: string;
  effectiveOn: string;
  exactLimitAction: "CONTINUE" | "REQUIRE_APPROVAL" | "BLOCK_AT_COUNTER";
  excessPolicy: "REVIEW_ANY_EXCESS" | "BLOCK_ANY_EXCESS" | "BANDS";
  bands: Array<{ fromExclusiveMinor: number; toInclusiveMinor: number | null; action: "REQUIRE_APPROVAL" | "BLOCK_AT_COUNTER" }>;
};

export type SendingRulesRepository = {
  listRules(actorUserId: string, country: string): Promise<SendingResult<SendingRuleView[]>>;
  listAgentCountries(actorUserId: string, mainAgentId: string): Promise<SendingResult<string[]>>;
  createRule(input: DraftInput): Promise<SendingResult<SendingRuleView>>;
  updateRule(input: DraftInput & { ruleId: string }): Promise<SendingResult<SendingRuleView>>;
  removeRule(actorUserId: string, ruleId: string): Promise<SendingResult<{ id: string }>>;
  publishRule(actorUserId: string, ruleId: string): Promise<SendingResult<SendingRuleView>>;
  readCustomer(actorUserId: string, customerId: string): Promise<SendingResult<SendingEvaluation>>;
  proposeLimit(input: {
    actorUserId: string;
    customerId: string;
    singleMode: LimitMode;
    singleAmountMinor: number | null;
    monthlyMode: LimitMode;
    monthlyAmountMinor: number | null;
    reason: string;
    effectiveOn: string;
    expiresOn: string | null;
  }): Promise<SendingResult<{ id: string }>>;
  publishLimit(actorUserId: string, limitId: string): Promise<SendingResult<SendingEvaluation>>;
  listPurposes(actorUserId: string): Promise<SendingResult<Array<{ code: string; label: string; explanationRequired: boolean }>>>;
  renamePurpose(actorUserId: string, code: string, label: string): Promise<SendingResult<{ code: string; label: string }>>;
  recordPurpose(input: {
    actorUserId: string;
    remittanceId: string;
    code: string;
    explanation: string | null;
  }): Promise<SendingResult<{ purposeCode: string; purposeLabel: string }>>;
};

export function createSendingRules(prisma: PrismaClient): SendingRulesRepository {
  return {
    async listRules(actorUserId, country) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rows = (await prisma.sendingRuleVersion.findMany({
        orderBy: [{ scopeRegion: "asc" }, { versionNumber: "desc" }],
      })).filter((row) => row.scopeCountry.trim() === country);
      const views: SendingRuleView[] = [];
      for (const row of rows) {
        views.push(await presentRule(prisma, row));
      }
      return { status: "ok", value: views };
    },

    async listAgentCountries(actorUserId, mainAgentId) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const tenant = await prisma.mainAgent.findUnique({ where: { id: mainAgentId }, select: { id: true } });
      if (!tenant) {
        return { status: "not_found" };
      }
      const rows = await prisma.$queryRaw<Array<{ code: string }>>`
        SELECT DISTINCT code
        FROM (
          SELECT btrim(operating_country) AS code
          FROM app.main_agents
          WHERE id = ${mainAgentId}::uuid
            AND deactivated_at IS NULL
            AND operating_country IS NOT NULL
          UNION
          SELECT btrim(country_code) AS code
          FROM app.sub_agents
          WHERE main_agent_id = ${mainAgentId}::uuid
            AND deactivated_at IS NULL
            AND country_code IS NOT NULL
        ) countries
        WHERE code ~ '^[A-Z]{2}$'
        ORDER BY code
      `;
      return { status: "ok", value: rows.map((row) => row.code) };
    },

    async createRule(input) {
      if (!(await isPlatformAdmin(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      const checked = await validateRule(prisma, input);
      if (checked) {
        return checked;
      }
      const same = await findCountryDraft(prisma, input);
      if (same) {
        return writeDraft(prisma, same.id, input);
      }
      const ownerId = await agentForCountry(prisma, input.scopeCountry);
      if (!ownerId) {
        return { status: "invalid", reason: "country_agent", field: "scopeCountry" };
      }
      const owned = { ...input, mainAgentId: ownerId };
      const version = await prisma.sendingRuleVersion.aggregate({
        where: { mainAgentId: ownerId, scopeCountry: input.scopeCountry, scopeRegion: input.scopeRegion },
        _max: { versionNumber: true },
      });
      try {
        const created = await prisma.sendingRuleVersion.create({
          data: ruleData(owned, (version._max.versionNumber ?? 0) + 1),
        });
        await replaceBands(prisma, created.id, owned);
        await audit(prisma, owned.actorUserId, ownerId, "sending_rule_draft", created.id, {
          scopeCountry: owned.scopeCountry,
          scopeRegion: owned.scopeRegion,
          versionNumber: created.versionNumber,
        });
        return { status: "ok", value: await presentRule(prisma, created) };
      } catch (error) {
        const mapped = mapError(error);
        if (mapped.status !== "conflict") {
          return mapped;
        }
        const again = await findCountryDraft(prisma, input);
        return again ? writeDraft(prisma, again.id, input) : mapped;
      }
    },

    async updateRule(input) {
      if (!(await isPlatformAdmin(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await prisma.sendingRuleVersion.findUnique({ where: { id: input.ruleId } });
      if (!current || current.status !== "DRAFT") {
        return { status: "not_found" };
      }
      const checked = await validateRule(prisma, input);
      if (checked) {
        return checked;
      }
      return writeDraft(prisma, current.id, input);
    },

    async removeRule(actorUserId, ruleId) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await prisma.sendingRuleVersion.findUnique({ where: { id: ruleId } });
      if (!current) {
        return { status: "not_found" };
      }
      if (current.status !== "DRAFT") {
        return { status: "conflict", reason: "immutable" };
      }
      try {
        await prisma.$transaction(async (tx) => {
          await tx.sendingRuleExcessBand.deleteMany({ where: { ruleId: current.id } });
          await tx.sendingRuleVersion.delete({ where: { id: current.id } });
        });
        await audit(prisma, actorUserId, current.mainAgentId, "sending_rule_delete", current.id, {
          scopeCountry: current.scopeCountry.trim(),
          scopeRegion: current.scopeRegion,
          versionNumber: current.versionNumber,
        });
        return { status: "ok", value: { id: current.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async publishRule(actorUserId, ruleId) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await prisma.sendingRuleVersion.findUnique({ where: { id: ruleId } });
      if (!current || current.status !== "DRAFT") {
        return { status: "not_found" };
      }
      if (current.createdById === actorUserId) {
        return { status: "forbidden" };
      }
      const currency = current.currencyCode.trim();
      const timezone = current.timezone;
      const agents = await agentsInCountry(prisma, current.scopeCountry.trim());
      for (const agent of agents) {
        const lockedCurrency = agent.sendingCurrencyCode?.trim() ?? "";
        if (lockedCurrency && lockedCurrency !== currency) {
          return { status: "invalid", reason: "currency_locked", field: "currencyCode" };
        }
        if (agent.complianceTimezone && agent.complianceTimezone !== timezone) {
          return { status: "invalid", reason: "timezone_locked", field: "timezone" };
        }
      }
      try {
        const published = await prisma.$transaction(async (tx) => {
          for (const agent of agents) {
            if (agent.sendingCurrencyCode && agent.complianceTimezone) {
              continue;
            }
            await tx.mainAgent.update({
              where: { id: agent.id },
              data: {
                sendingCurrencyCode: agent.sendingCurrencyCode ?? currency,
                complianceTimezone: agent.complianceTimezone ?? timezone,
              },
            });
          }
          return tx.sendingRuleVersion.update({
            where: { id: current.id },
            data: { status: "PUBLISHED", publishedById: actorUserId, publishedAt: new Date() },
          });
        });
        await audit(prisma, actorUserId, current.mainAgentId, "sending_rule_publish", published.id, {
          scopeCountry: published.scopeCountry.trim(),
          scopeRegion: published.scopeRegion,
          versionNumber: published.versionNumber,
          singleMode: published.singleMode,
          singleAmountMinor: numberOrNull(published.singleAmountMinor),
          monthlyMode: published.monthlyMode,
          monthlyAmountMinor: numberOrNull(published.monthlyAmountMinor),
        });
        return { status: "ok", value: await presentRule(prisma, published) };
      } catch (error) {
        return mapError(error);
      }
    },

    async readCustomer(actorUserId, customerId) {
      const customer = await visibleCustomer(prisma, actorUserId, customerId);
      if (!customer) {
        return { status: "not_found" };
      }
      return { status: "ok", value: await evaluate(prisma, customer) };
    },

    async proposeLimit(input) {
      if (!(await isPlatformAdmin(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      const customer = await prisma.customer.findUnique({
        where: { id: input.customerId },
        select: { id: true, mainAgentId: true, residenceCountry: true, residenceRegion: true },
      });
      if (!customer) {
        return { status: "not_found" };
      }
      const shaped = shapeLimit(input);
      if (shaped.status !== "ok") {
        return shaped;
      }
      const version = await prisma.customerSendingLimit.aggregate({
        where: { customerId: customer.id },
        _max: { versionNumber: true },
      });
      try {
        const created = await prisma.customerSendingLimit.create({
          data: {
            mainAgentId: customer.mainAgentId,
            customerId: customer.id,
            versionNumber: (version._max.versionNumber ?? 0) + 1,
            status: "DRAFT",
            singleMode: input.singleMode,
            singleAmountMinor: input.singleMode === "SET_AMOUNT" ? input.singleAmountMinor : null,
            monthlyMode: input.monthlyMode,
            monthlyAmountMinor: input.monthlyMode === "SET_AMOUNT" ? input.monthlyAmountMinor : null,
            reason: input.reason.trim(),
            effectiveOn: dateOnly(input.effectiveOn),
            expiresOn: input.expiresOn ? dateOnly(input.expiresOn) : null,
            createdById: input.actorUserId,
          },
        });
        await audit(prisma, input.actorUserId, customer.mainAgentId, "customer_limit_draft", created.id, {
          singleMode: input.singleMode,
          monthlyMode: input.monthlyMode,
        });
        return { status: "ok", value: { id: created.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async publishLimit(actorUserId, limitId) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await prisma.customerSendingLimit.findUnique({ where: { id: limitId } });
      if (!current || current.status !== "DRAFT") {
        return { status: "not_found" };
      }
      if (current.createdById === actorUserId) {
        return { status: "forbidden" };
      }
      const customer = await prisma.customer.findUnique({
        where: { id: current.customerId },
        select: { id: true, mainAgentId: true, residenceCountry: true, residenceRegion: true },
      });
      if (!customer) {
        return { status: "not_found" };
      }
      const comparison = await regionalFor(prisma, customer, current.effectiveOn.toISOString().slice(0, 10));
      if (!comparison) {
        return { status: "conflict", reason: "missing_configuration" };
      }
      const above = aboveRegional(current.singleAmountMinor, comparison.single) || aboveRegional(current.monthlyAmountMinor, comparison.monthly);
      if (above) {
        return { status: "invalid", reason: "above_regional" };
      }
      try {
        await prisma.customerSendingLimit.update({
          where: { id: current.id },
          data: { status: "PUBLISHED", publishedById: actorUserId, publishedAt: new Date() },
        });
        await audit(prisma, actorUserId, customer.mainAgentId, "customer_limit_publish", current.id, {
          singleAmountMinor: numberOrNull(current.singleAmountMinor),
          monthlyAmountMinor: numberOrNull(current.monthlyAmountMinor),
        });
        return { status: "ok", value: await evaluate(prisma, customer) };
      } catch (error) {
        return mapError(error);
      }
    },

    async listPurposes(actorUserId) {
      if (!(await knownUser(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rows = await prisma.transferPurpose.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } });
      return {
        status: "ok",
        value: rows.map((row) => ({ code: row.code, label: row.label, explanationRequired: row.explanationRequired })),
      };
    },

    async renamePurpose(actorUserId, code, label) {
      if (!(await isPlatformAdmin(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const purpose = await prisma.transferPurpose.findUnique({ where: { code } });
      if (!purpose) {
        return { status: "not_found" };
      }
      const updated = await prisma.transferPurpose.update({ where: { code }, data: { label: label.trim() } });
      await audit(prisma, actorUserId, null, "transfer_purpose_rename", purpose.id, { code });
      return { status: "ok", value: { code: updated.code, label: updated.label } };
    },

    async recordPurpose(input) {
      const purpose = await prisma.transferPurpose.findUnique({ where: { code: input.code } });
      if (!purpose || !purpose.active) {
        return { status: "invalid", reason: "invalid", field: "code" };
      }
      if (purpose.explanationRequired && !input.explanation?.trim()) {
        return { status: "invalid", reason: "explanation_required", field: "explanation" };
      }
      const draft = await prisma.remittance.findFirst({
        where: { id: input.remittanceId, actorUserId: input.actorUserId, status: "DRAFT" },
        select: { id: true, mainAgentId: true },
      });
      if (!draft) {
        return { status: "not_found" };
      }
      await prisma.remittance.update({
        where: { id: draft.id },
        data: {
          purposeCode: purpose.code,
          purposeLabel: purpose.label,
          purposeExplanation: purpose.explanationRequired ? input.explanation?.trim() ?? null : null,
        },
      });
      await audit(prisma, input.actorUserId, draft.mainAgentId, "transfer_purpose_record", draft.id, { code: purpose.code });
      return { status: "ok", value: { purposeCode: purpose.code, purposeLabel: purpose.label } };
    },
  };
}

function ruleData(input: DraftInput & { mainAgentId: string }, versionNumber: number) {
  return {
    mainAgentId: input.mainAgentId,
    scopeCountry: input.scopeCountry,
    scopeRegion: input.scopeRegion,
    versionNumber,
    status: "DRAFT",
    singleMode: input.singleMode,
    singleAmountMinor: input.singleMode === "SET_AMOUNT" ? input.singleAmountMinor : null,
    monthlyMode: input.monthlyMode,
    monthlyAmountMinor: input.monthlyMode === "SET_AMOUNT" ? input.monthlyAmountMinor : null,
    currencyCode: input.currencyCode,
    timezone: input.timezone,
    effectiveOn: dateOnly(input.effectiveOn),
    exactLimitAction: input.exactLimitAction,
    excessPolicy: input.excessPolicy,
    jurisdictionBasis: "SENDER_RESIDENCE",
    exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW",
    createdById: input.actorUserId,
  };
}

async function replaceBands(prisma: PrismaClient, ruleId: string, input: DraftInput): Promise<void> {
  await prisma.sendingRuleExcessBand.deleteMany({ where: { ruleId } });
  if (input.excessPolicy !== "BANDS") {
    return;
  }
  await prisma.sendingRuleExcessBand.createMany({
    data: input.bands.map((band, index) => ({
      ruleId,
      sortOrder: index + 1,
      fromExclusiveMinor: band.fromExclusiveMinor,
      toInclusiveMinor: band.toInclusiveMinor,
      action: band.action,
    })),
  });
}

async function validateRule(prisma: PrismaClient, input: DraftInput): Promise<SendingResult<never> | undefined> {
  if (input.excessPolicy === "BANDS" && !excessBandsCover(input.bands)) {
    return { status: "invalid", reason: "bands", field: "bands" };
  }
  if (input.excessPolicy !== "BANDS" && input.bands.length > 0) {
    return { status: "invalid", reason: "bands", field: "bands" };
  }
  if (!/^[A-Z]{2}$/.test(input.scopeCountry) || !/^[A-Z]{3}$/.test(input.currencyCode)) {
    return { status: "invalid", reason: "invalid" };
  }
  if (input.currencyCode !== "USD") {
    return { status: "invalid", reason: "usd_only", field: "currencyCode" };
  }
  if (input.scopeRegion === null && (input.singleMode === "INHERIT" || input.monthlyMode === "INHERIT")) {
    return { status: "invalid", reason: "country_requires_explicit_mode", field: "singleMode" };
  }
  if ((input.singleMode === "SET_AMOUNT") !== (input.singleAmountMinor !== null)) {
    return { status: "invalid", reason: "amount_required", field: "singleAmountMinor" };
  }
  if ((input.monthlyMode === "SET_AMOUNT") !== (input.monthlyAmountMinor !== null)) {
    return { status: "invalid", reason: "amount_required", field: "monthlyAmountMinor" };
  }
  const zone = await timezoneExists(prisma, input.timezone);
  if (!zone) {
    return { status: "invalid", reason: "invalid", field: "timezone" };
  }
  const currency = await prisma.currency.findUnique({ where: { code: input.currencyCode }, select: { isEnabled: true } });
  if (!currency?.isEnabled) {
    return { status: "invalid", reason: "currency_unavailable", field: "currencyCode" };
  }
  return undefined;
}

function shapeLimit(input: { singleMode: LimitMode; monthlyMode: LimitMode; singleAmountMinor: number | null; monthlyAmountMinor: number | null; reason: string; expiresOn: string | null; effectiveOn: string }): SendingResult<true> {
  if (input.singleMode === "NONE" && input.monthlyMode === "NONE") {
    return { status: "invalid", reason: "amount_required" };
  }
  if ((input.singleMode === "SET_AMOUNT") !== (input.singleAmountMinor !== null)) {
    return { status: "invalid", reason: "amount_required", field: "singleAmountMinor" };
  }
  if ((input.monthlyMode === "SET_AMOUNT") !== (input.monthlyAmountMinor !== null)) {
    return { status: "invalid", reason: "amount_required", field: "monthlyAmountMinor" };
  }
  if (!input.reason.trim()) {
    return { status: "invalid", reason: "reason_required", field: "reason" };
  }
  if (input.expiresOn && input.expiresOn <= input.effectiveOn) {
    return { status: "invalid", reason: "invalid", field: "expiresOn" };
  }
  return { status: "ok", value: true };
}

async function presentRule(prisma: PrismaClient, row: {
  id: string;
  mainAgentId: string;
  scopeCountry: string;
  scopeRegion: string | null;
  versionNumber: number;
  status: string;
  singleMode: string;
  singleAmountMinor: bigint | null;
  monthlyMode: string;
  monthlyAmountMinor: bigint | null;
  currencyCode: string;
  timezone: string;
  effectiveOn: Date;
  exactLimitAction?: string;
  excessPolicy?: string;
  jurisdictionBasis?: string;
  exceededOutcome: string;
}): Promise<SendingRuleView> {
  const preview = await previewRule(prisma, row);
  const bands = await prisma.sendingRuleExcessBand.findMany({
    where: { ruleId: row.id },
    orderBy: { sortOrder: "asc" },
  });
  const exact = row.exactLimitAction === "REQUIRE_APPROVAL" || row.exactLimitAction === "BLOCK_AT_COUNTER"
    ? row.exactLimitAction
    : "CONTINUE";
  const policy = row.excessPolicy === "BLOCK_ANY_EXCESS" || row.excessPolicy === "BANDS"
    ? row.excessPolicy
    : "REVIEW_ANY_EXCESS";
  return {
    id: row.id,
    mainAgentId: row.mainAgentId,
    scopeCountry: row.scopeCountry.trim(),
    scopeRegion: row.scopeRegion,
    versionNumber: row.versionNumber,
    status: row.status,
    singleMode: row.singleMode as Mode,
    singleAmountMinor: numberOrNull(row.singleAmountMinor),
    monthlyMode: row.monthlyMode as Mode,
    monthlyAmountMinor: numberOrNull(row.monthlyAmountMinor),
    currencyCode: row.currencyCode.trim(),
    timezone: row.timezone,
    effectiveOn: row.effectiveOn.toISOString().slice(0, 10),
    exactLimitAction: exact,
    excessPolicy: policy,
    jurisdictionBasis: "SENDER_RESIDENCE",
    bands: bands.map((band) => ({
      fromExclusiveMinor: Number(band.fromExclusiveMinor),
      toInclusiveMinor: band.toInclusiveMinor === null ? null : Number(band.toInclusiveMinor),
      action: band.action === "BLOCK_AT_COUNTER" ? "BLOCK_AT_COUNTER" : "REQUIRE_APPROVAL",
    })),
    exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW",
    preview,
  };
}

async function previewRule(prisma: PrismaClient, row: {
  mainAgentId: string;
  scopeCountry: string;
  scopeRegion: string | null;
  singleMode: string;
  singleAmountMinor: bigint | null;
  monthlyMode: string;
  monthlyAmountMinor: bigint | null;
  timezone: string;
  effectiveOn: Date;
}): Promise<{ single: ThresholdView; monthly: ThresholdView; thresholdMeaning: string }> {
  const asOf = row.effectiveOn.toISOString().slice(0, 10);
  const country = row.scopeRegion
    ? await activeRule(prisma, row.scopeCountry.trim(), null, asOf)
    : null;
  return {
    single: previewSide(row.singleMode as Mode, numberOrNull(row.singleAmountMinor), country, "single"),
    monthly: previewSide(row.monthlyMode as Mode, numberOrNull(row.monthlyAmountMinor), country, "monthly"),
    thresholdMeaning,
  };
}

function previewSide(mode: Mode, amount: number | null, country: RuleRow | null, kind: "single" | "monthly"): ThresholdView {
  if (mode === "SET_AMOUNT") {
    return { regional: amount, individual: null, effective: amount, regionalMode: "SET_AMOUNT" };
  }
  if (mode === "NO_THRESHOLD") {
    return { regional: null, individual: null, effective: null, regionalMode: "NO_THRESHOLD" };
  }
  const inherited = country ? sideAmount(country, kind) : "missing";
  if (inherited === "missing") {
    return { regional: null, individual: null, effective: null, regionalMode: "MISSING" };
  }
  return {
    regional: inherited.amount,
    individual: null,
    effective: inherited.amount,
    regionalMode: inherited.amount === null ? "NO_THRESHOLD" : "SET_AMOUNT",
  };
}

async function evaluate(prisma: PrismaClient, customer: {
  id: string;
  mainAgentId: string;
  residenceCountry: string | null;
  residenceRegion: string | null;
}): Promise<SendingEvaluation> {
  const empty = emptyThreshold();
  const tenant = await prisma.mainAgent.findUnique({
    where: { id: customer.mainAgentId },
    select: { sendingCurrencyCode: true, complianceTimezone: true },
  });
  const timezone = tenant?.complianceTimezone ?? null;
  const local = timezone ? await localCalendar(prisma, timezone) : null;
  const country = customer.residenceCountry?.trim() ?? "";
  if (!country || !local) {
    return blocked(customer.id, empty);
  }
  const regional = await regionalFor(prisma, customer, local.today);
  if (!regional) {
    return blocked(customer.id, empty, tenant?.sendingCurrencyCode?.trim() ?? null, timezone, local.monthStart);
  }
  const individual = await activeLimit(prisma, customer.id, local.today);
  const single = combine(regional.single, individual?.single ?? null);
  const monthly = combine(regional.monthly, individual?.monthly ?? null);
  const usesIndividual = individual !== null && (individual.single !== null || individual.monthly !== null);
  const drafts = await prisma.customerSendingLimit.findMany({
    where: { customerId: customer.id, status: "DRAFT" },
    orderBy: { versionNumber: "desc" },
  });
  return {
    customerId: customer.id,
    policy: usesIndividual ? "individual" : "regional",
    notice: usesIndividual ? "Individual limit" : "Uses regional policy",
    release: "configured",
    reason: null,
    currencyCode: tenant?.sendingCurrencyCode?.trim() ?? null,
    timezone,
    monthStart: local.monthStart,
    exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW",
    thresholdMeaning,
    single,
    monthly,
    drafts: drafts.map((draft) => ({
      id: draft.id,
      createdById: draft.createdById,
      singleAmountMinor: numberOrNull(draft.singleAmountMinor),
      monthlyAmountMinor: numberOrNull(draft.monthlyAmountMinor),
      reason: draft.reason,
      effectiveOn: draft.effectiveOn.toISOString().slice(0, 10),
      expiresOn: draft.expiresOn ? draft.expiresOn.toISOString().slice(0, 10) : null,
    })),
  };
}

function blocked(
  customerId: string,
  empty: ThresholdView,
  currencyCode: string | null = null,
  timezone: string | null = null,
  monthStart: string | null = null,
): SendingEvaluation {
  return {
    customerId,
    policy: "missing",
    notice: "Missing regional policy. Release is blocked.",
    release: "blocked",
    reason: "missing_configuration",
    currencyCode,
    timezone,
    monthStart,
    exceededOutcome: null,
    thresholdMeaning,
    single: empty,
    monthly: empty,
    drafts: [],
  };
}

async function regionalFor(
  prisma: PrismaClient,
  customer: { mainAgentId: string; residenceCountry: string | null; residenceRegion: string | null },
  asOf: string,
): Promise<{ single: { amount: number | null } | "missing"; monthly: { amount: number | null } | "missing" } | null> {
  const countryCode = customer.residenceCountry?.trim() ?? "";
  if (!countryCode) {
    return null;
  }
  const country = await activeRule(prisma, countryCode, null, asOf);
  const region = customer.residenceRegion
    ? await activeRule(prisma, countryCode, customer.residenceRegion, asOf)
    : null;
  const single = resolveSide(country, region, "single");
  const monthly = resolveSide(country, region, "monthly");
  if (single === "missing" || monthly === "missing") {
    return null;
  }
  return { single, monthly };
}

function resolveSide(country: RuleRow | null, region: RuleRow | null, kind: "single" | "monthly"): { amount: number | null } | "missing" {
  const regionMode = region ? (kind === "single" ? region.single_mode : region.monthly_mode) : null;
  if (region && regionMode === "SET_AMOUNT") {
    return { amount: sideAmount(region, kind) === "missing" ? null : (sideAmount(region, kind) as { amount: number | null }).amount };
  }
  if (region && regionMode === "NO_THRESHOLD") {
    return { amount: null };
  }
  if (!country) {
    return "missing";
  }
  return sideAmount(country, kind);
}

function sideAmount(rule: RuleRow, kind: "single" | "monthly"): { amount: number | null } | "missing" {
  const mode = kind === "single" ? rule.single_mode : rule.monthly_mode;
  const amount = kind === "single" ? rule.single_amount_minor : rule.monthly_amount_minor;
  if (mode === "SET_AMOUNT") {
    return { amount: numberOrNull(amount) };
  }
  if (mode === "NO_THRESHOLD") {
    return { amount: null };
  }
  return "missing";
}

function combine(regional: { amount: number | null } | "missing", individual: number | null): ThresholdView {
  if (regional === "missing") {
    return emptyThreshold();
  }
  const effective = individual === null ? regional.amount : regional.amount === null ? individual : Math.min(regional.amount, individual);
  return {
    regional: regional.amount,
    individual,
    effective,
    regionalMode: regional.amount === null ? "NO_THRESHOLD" : "SET_AMOUNT",
  };
}

function aboveRegional(individual: bigint | null, regional: { amount: number | null } | "missing"): boolean {
  if (individual === null || regional === "missing" || regional.amount === null) {
    return false;
  }
  return Number(individual) > regional.amount;
}

async function activeRule(
  prisma: PrismaClient,
  country: string,
  region: string | null,
  asOf: string,
): Promise<RuleRow | null> {
  const rows = region === null
    ? await prisma.$queryRaw<RuleRow[]>`
        SELECT id, scope_region, single_mode, single_amount_minor, monthly_mode, monthly_amount_minor, effective_on::text AS effective_on
        FROM app.sending_rule_versions
        WHERE btrim(scope_country) = ${country}
          AND scope_region IS NULL
          AND status = 'PUBLISHED'
          AND effective_on <= ${asOf}::date
        ORDER BY effective_on DESC
        LIMIT 1
      `
    : await prisma.$queryRaw<RuleRow[]>`
        SELECT id, scope_region, single_mode, single_amount_minor, monthly_mode, monthly_amount_minor, effective_on::text AS effective_on
        FROM app.sending_rule_versions
        WHERE btrim(scope_country) = ${country}
          AND scope_region = ${region}
          AND status = 'PUBLISHED'
          AND effective_on <= ${asOf}::date
        ORDER BY effective_on DESC
        LIMIT 1
      `;
  return rows[0] ?? null;
}

async function agentsInCountry(prisma: PrismaClient, country: string) {
  const rows = await prisma.mainAgent.findMany({
    where: { deactivatedAt: null },
    select: { id: true, operatingCountry: true, countryCode: true, sendingCurrencyCode: true, complianceTimezone: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.filter((row) => (row.operatingCountry?.trim() || row.countryCode?.trim() || "") === country);
}

async function agentForCountry(prisma: PrismaClient, country: string): Promise<string | null> {
  const agents = await agentsInCountry(prisma, country);
  return agents[0]?.id ?? null;
}

async function findCountryDraft(prisma: PrismaClient, input: { scopeCountry: string; scopeRegion: string | null }) {
  const rows = await prisma.sendingRuleVersion.findMany({ where: { status: "DRAFT" } });
  return rows.find((row) => samePlace(row, input)) ?? null;
}

async function activeLimit(prisma: PrismaClient, customerId: string, asOf: string): Promise<{ single: number | null; monthly: number | null } | null> {
  const rows = await prisma.$queryRaw<Array<{ single_mode: LimitMode; single_amount_minor: bigint | null; monthly_mode: LimitMode; monthly_amount_minor: bigint | null }>>`
    SELECT single_mode, single_amount_minor, monthly_mode, monthly_amount_minor
    FROM app.customer_sending_limits
    WHERE customer_id = ${customerId}::uuid
      AND status = 'PUBLISHED'
      AND effective_on <= ${asOf}::date
      AND (expires_on IS NULL OR expires_on > ${asOf}::date)
    ORDER BY effective_on DESC
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    single: row.single_mode === "SET_AMOUNT" ? numberOrNull(row.single_amount_minor) : null,
    monthly: row.monthly_mode === "SET_AMOUNT" ? numberOrNull(row.monthly_amount_minor) : null,
  };
}

async function localCalendar(prisma: PrismaClient, timezone: string): Promise<{ today: string; monthStart: string } | null> {
  const rows = await prisma.$queryRaw<Array<{ today: string; month_start: string }>>`
    SELECT to_char((timezone(${timezone}, clock_timestamp()))::date, 'YYYY-MM-DD') AS today,
           to_char(date_trunc('month', timezone(${timezone}, clock_timestamp()))::date, 'YYYY-MM-DD') AS month_start
  `;
  const row = rows[0];
  return row ? { today: row.today, monthStart: row.month_start } : null;
}

async function timezoneExists(prisma: PrismaClient, timezone: string): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT timezone(${timezone}, clock_timestamp())`;
    return true;
  } catch {
    return false;
  }
}

async function visibleCustomer(prisma: PrismaClient, actorUserId: string, customerId: string) {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, mainAgentId: true, residenceCountry: true, residenceRegion: true },
  });
  if (!customer) {
    return null;
  }
  if (await isPlatformAdmin(prisma, actorUserId)) {
    return customer;
  }
  const membership = await prisma.membership.findFirst({
    where: { appUserId: actorUserId, mainAgentId: customer.mainAgentId, deactivatedAt: null },
    select: { id: true },
  });
  return membership ? customer : null;
}

async function isPlatformAdmin(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  const grant = await prisma.platformGrant.findFirst({
    where: { appUserId: actorUserId, role: "PLATFORM_ADMIN" },
    select: { id: true },
  });
  return grant !== null;
}

async function knownUser(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  const user = await prisma.appUser.findUnique({ where: { id: actorUserId }, select: { disabledAt: true } });
  return user !== null && user.disabledAt === null;
}

async function audit(
  prisma: PrismaClient,
  actorUserId: string,
  mainAgentId: string | null,
  action: string,
  entityId: string,
  metadata: Prisma.InputJsonObject,
): Promise<void> {
  await prisma.auditEvent.create({
    data: { mainAgentId, actorUserId, action, entityType: "sending_policy", entityId, metadata },
  });
}

function emptyThreshold(): ThresholdView {
  return { regional: null, individual: null, effective: null, regionalMode: "MISSING" };
}

function numberOrNull(value: bigint | null): number | null {
  return value === null ? null : Number(value);
}

function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function samePlace(
  row: { scopeCountry: string; scopeRegion: string | null },
  input: { scopeCountry: string; scopeRegion: string | null },
): boolean {
  const region = (value: string | null) => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : null;
  };
  return row.scopeCountry.trim() === input.scopeCountry.trim() && region(row.scopeRegion) === region(input.scopeRegion);
}

async function writeDraft(prisma: PrismaClient, ruleId: string, input: DraftInput): Promise<SendingResult<SendingRuleView>> {
  try {
    const updated = await prisma.sendingRuleVersion.update({
      where: { id: ruleId },
      data: {
        singleMode: input.singleMode,
        singleAmountMinor: input.singleMode === "SET_AMOUNT" ? input.singleAmountMinor : null,
        monthlyMode: input.monthlyMode,
        monthlyAmountMinor: input.monthlyMode === "SET_AMOUNT" ? input.monthlyAmountMinor : null,
        currencyCode: input.currencyCode,
        timezone: input.timezone,
        effectiveOn: dateOnly(input.effectiveOn),
        exactLimitAction: input.exactLimitAction,
        excessPolicy: input.excessPolicy,
      },
    });
    await replaceBands(prisma, updated.id, input);
    return { status: "ok", value: await presentRule(prisma, updated) };
  } catch (error) {
    return mapError(error);
  }
}

function mapError(error: unknown): SendingResult<never> {
  const text = error instanceof Error ? error.message : "";
  if (text.includes("immutable")) {
    return { status: "conflict", reason: "immutable" };
  }
  if (text.includes("ambiguous") || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
    return { status: "conflict", reason: "ambiguous" };
  }
  throw error;
}
