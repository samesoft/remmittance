import { Prisma, PrismaClient } from "./generated/prisma/client";
import {
  allocateCommission,
  commissionPlanError,
  percentToBps,
  quoteTtlMs,
  sendingSubAgentShare,
  type CommissionPlan,
} from "./commissions";
import { errorText, mapFinanceError, type FinanceResult } from "./finance";
import { formatMajor, quoteFee, type FeeRule, type GrantRule, type PromotionRule, type Rate } from "./fees";
import { payoutPlaces, type PayoutCountry } from "./payout-places";
import { receiverPlaceIsListed, recordReceiverPlace } from "./receiver-place";
import type { TransferDraft } from "./transfers";

type PlanRow = {
  id: string;
  versionNumber: number;
  platformBps: number;
  poolBps: number;
  sendingSubAgentBps: number;
  payingAgentBps: number;
  status: string;
  createdById: string;
};

export type OperatorQuote =
  | {
      available: true;
      id: string;
      expiresAt: string;
      fromCountry: string;
      toCountry: string;
      currencyCode: string;
      principalMinor: string;
      feeMinor: string;
      totalMinor: string;
      chargedPercent: string;
      explanation: string;
      offer: { grantId: string; percent: string; savingsMinor: string; label: string } | null;
    }
  | { available: false; reason: string; explanation: string };

type FeePlanResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "conflict"; reason: string }
  | { status: "invalid"; reason: string };

export type TransferPricingRepository = {
  listPlans(actorUserId: string): Promise<PlanRow[] | "forbidden">;
  createPlan(input: {
    actorUserId: string;
    platformPercent: string;
    poolPercent: string;
    sendingSubAgentPercent: string;
    payingAgentPercent: string;
  }): Promise<FeePlanResult<{ id: string }>>;
  publishPlan(input: { actorUserId: string; id: string }): Promise<FeePlanResult<{ id: string }>>;
  previewShares(input: {
    actorUserId: string;
    feeMinor: number;
  }): Promise<FeePlanResult<{
    planId: string;
    platformMinor: string;
    sendingSubAgentMinor: string;
    payingAgentMinor: string;
    sendingMainAgentMinor: string;
  }>>;
  listPayoutPlaces(input: { actorUserId: string; membershipId: string }): Promise<FeePlanResult<PayoutCountry[]>>;
  quote(input: {
    actorUserId: string;
    membershipId: string;
    toCountry: string;
    principalMinor: number;
    chosenGrantId?: string | null;
  }): Promise<FeePlanResult<OperatorQuote>>;
  acceptQuote(input: {
    actorUserId: string;
    membershipId: string;
    quoteId: string;
    senderCustomerId: string;
    receiverCustomerId: string;
    sourceAmountMinor: number;
    feeMinor?: number;
    idempotencyKey: string;
    destinationCountry?: string;
    destinationCity?: string;
  }): Promise<FinanceResult<TransferDraft>>;
};

export function createTransferPricing(prisma: PrismaClient): TransferPricingRepository {
  return {
    async listPlans(actorUserId) {
      if (!(await finance(prisma, actorUserId))) {
        return "forbidden";
      }
      return prisma.commissionPlanVersion.findMany({ orderBy: { versionNumber: "desc" } });
    },

    async createPlan(input) {
      if (!(await finance(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      const plan = planFromPercents(input);
      if (!plan) {
        return { status: "invalid", reason: "percent" };
      }
      const reason = commissionPlanError(plan);
      if (reason) {
        return { status: "invalid", reason };
      }
      const latest = await prisma.commissionPlanVersion.findFirst({ orderBy: { versionNumber: "desc" } });
      try {
        const row = await prisma.commissionPlanVersion.create({
          data: {
            versionNumber: (latest?.versionNumber ?? 0) + 1,
            ...plan,
            status: "DRAFT",
            createdById: input.actorUserId,
          },
        });
        return { status: "ok", value: { id: row.id } };
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          return { status: "conflict", reason: "draft_exists" };
        }
        return { status: "invalid", reason: "plan" };
      }
    },

    async publishPlan(input) {
      if (!(await finance(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      const row = await prisma.commissionPlanVersion.findUnique({ where: { id: input.id } });
      if (!row || row.status !== "DRAFT") {
        return { status: "not_found" };
      }
      await prisma.commissionPlanVersion.update({
        where: { id: row.id },
        data: { status: "PUBLISHED", publishedById: input.actorUserId, publishedAt: new Date() },
      });
      return { status: "ok", value: { id: row.id } };
    },

    async previewShares(input) {
      if (!(await finance(prisma, input.actorUserId))) {
        return { status: "forbidden" };
      }
      if (!Number.isInteger(input.feeMinor) || input.feeMinor < 0) {
        return { status: "invalid", reason: "amount" };
      }
      const published = await currentPlan(prisma);
      if (!published) {
        return { status: "invalid", reason: "no_commission_plan" };
      }
      const shares = allocateCommission(BigInt(input.feeMinor), published.plan);
      return {
        status: "ok",
        value: {
          planId: published.id,
          platformMinor: shares.platformMinor.toString(),
          sendingSubAgentMinor: shares.sendingSubAgentMinor.toString(),
          payingAgentMinor: shares.payingAgentMinor.toString(),
          sendingMainAgentMinor: shares.sendingMainAgentMinor.toString(),
        },
      };
    },

    async listPayoutPlaces(input) {
      const desk = await deskContext(prisma, input.actorUserId, input.membershipId);
      if (!desk) {
        return { status: "forbidden" };
      }
      const [branches, mains] = await Promise.all([
        prisma.subAgent.findMany({
          where: { deactivatedAt: null, mainAgent: { deactivatedAt: null }, countryCode: { not: null } },
          select: { countryCode: true, locality: true },
        }),
        prisma.mainAgent.findMany({
          where: {
            deactivatedAt: null,
            OR: [{ operatingCountry: { not: null } }, { countryCode: { not: null } }],
          },
          select: { operatingCountry: true, countryCode: true, locality: true },
        }),
      ]);
      return {
        status: "ok",
        value: payoutPlaces([
          ...branches.map((branch) => ({ country: branch.countryCode, city: branch.locality })),
          ...mains.map((agent) => ({ country: agent.operatingCountry ?? agent.countryCode, city: agent.locality })),
        ]),
      };
    },

    async quote(input) {
      const desk = await deskContext(prisma, input.actorUserId, input.membershipId);
      if (!desk) {
        return { status: "forbidden" };
      }
      const toCountry = input.toCountry.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(toCountry) || !Number.isInteger(input.principalMinor) || input.principalMinor <= 0) {
        return { status: "invalid", reason: "quote" };
      }
      if (!desk.country || !desk.currencyCode || desk.exponent === null) {
        return {
          status: "ok",
          value: {
            available: false,
            reason: "workplace",
            explanation: "This outlet has no operating country or sending currency, so a fee cannot be calculated.",
          },
        };
      }
      const rules = await publishedRules(prisma, desk.country, toCountry);
      const plan = await currentPlan(prisma);
      const at = new Date();
      const chosen = input.chosenGrantId ? rules.grants.find((grant) => grant.id === input.chosenGrantId) ?? null : null;
      const common = {
        fromCountry: desk.country,
        toCountry,
        currencyCode: desk.currencyCode,
        principalMinor: BigInt(input.principalMinor),
        mainAgentId: desk.mainAgentId,
        at,
        selector: "operator" as const,
        defaultFee: rules.defaultFee,
        corridorFee: rules.corridorFee,
        promotions: rules.promotions,
      };
      const priced = quoteFee({
        ...common,
        chosenGrantId: input.chosenGrantId ?? null,
        chosenGrant: chosen,
      });
      if (priced.status !== "priced") {
        return {
          status: "ok",
          value: {
            available: false,
            reason: priced.reason,
            explanation: priced.explanation.join(" "),
          },
        };
      }
      if (!plan) {
        return {
          status: "ok",
          value: {
            available: false,
            reason: "no_commission_plan",
            explanation: "A commission plan is not published, so this transfer cannot be submitted.",
          },
        };
      }
      const chargedRate = exactChargedRate(priced, rules, chosen);
      if (!chargedRate) {
        return { status: "invalid", reason: "rate" };
      }
      const offer = bestOffer(rules.grants, common, BigInt(priced.feeMinor), priced.offer?.applied ? priced.offer.ruleId : null, desk.exponent);
      const assigned = await assignedSubAgentBps(prisma, desk.subAgentId);
      const shares = allocateCommission(BigInt(priced.feeMinor), sendingSubAgentShare(plan.plan, assigned));
      const saved = await prisma.transferQuote.create({
        data: {
          membershipId: desk.membershipId,
          mainAgentId: desk.mainAgentId,
          subAgentId: desk.subAgentId,
          fromCountry: desk.country,
          toCountry,
          currencyCode: desk.currencyCode,
          principalMinor: BigInt(input.principalMinor),
          feeMinor: BigInt(priced.feeMinor),
          totalMinor: BigInt(priced.totalMinor),
          rateNumerator: chargedRate.numerator,
          rateDenominator: chargedRate.denominator,
          defaultVersionId: priced.base.source === "default" ? priced.base.ruleId : null,
          corridorVersionId: priced.base.source === "corridor" ? priced.base.ruleId : null,
          promotionId: priced.promotion?.ruleId ?? null,
          grantId: priced.offer?.applied ? priced.offer.ruleId : null,
          planId: plan.id,
          platformMinor: shares.platformMinor,
          sendingMainMinor: shares.sendingMainAgentMinor,
          sendingSubMinor: shares.sendingSubAgentMinor,
          payingMinor: shares.payingAgentMinor,
          expiresAt: new Date(at.getTime() + quoteTtlMs),
        },
      });
      return {
        status: "ok",
        value: {
          available: true,
          id: saved.id,
          expiresAt: saved.expiresAt.toISOString(),
          fromCountry: desk.country,
          toCountry,
          currencyCode: desk.currencyCode,
          principalMinor: priced.principalMinor,
          feeMinor: priced.feeMinor,
          totalMinor: priced.totalMinor,
          chargedPercent: priced.chargedPercent,
          explanation: priced.explanation.join(" "),
          offer,
        },
      };
    },

    async acceptQuote(input) {
      const quote = await prisma.transferQuote.findUnique({ where: { id: input.quoteId } });
      if (!quote) {
        return { status: "not_found" };
      }
      const desk = await deskContext(prisma, input.actorUserId, input.membershipId);
      if (!desk || desk.membershipId !== quote.membershipId) {
        return { status: "forbidden" };
      }
      if (quote.expiresAt.getTime() <= Date.now()) {
        return { status: "conflict", reason: "quote_expired" };
      }
      if (quote.principalMinor !== BigInt(input.sourceAmountMinor)) {
        return { status: "conflict", reason: "quote_mismatch" };
      }
      if (
        input.destinationCountry &&
        input.destinationCountry.trim().toUpperCase() !== quote.toCountry.trim().toUpperCase()
      ) {
        return { status: "conflict", reason: "quote_mismatch" };
      }
      if (input.feeMinor !== undefined && BigInt(input.feeMinor) !== quote.feeMinor) {
        return { status: "conflict", reason: "fee_changed" };
      }
      if (
        (input.destinationCountry || input.destinationCity) &&
        !(await receiverPlaceIsListed(prisma, input.destinationCountry ?? "", input.destinationCity ?? ""))
      ) {
        return { status: "invalid" };
      }
      const draft = await callDraft(prisma, {
        actorUserId: input.actorUserId,
        senderCustomerId: input.senderCustomerId,
        receiverCustomerId: input.receiverCustomerId,
        sourceAmountMinor: input.sourceAmountMinor,
        feeMinor: Number(quote.feeMinor),
        idempotencyKey: input.idempotencyKey,
      });
      if (draft.status !== "ok") {
        return draft;
      }
      if (input.destinationCountry && input.destinationCity) {
        const recorded = await recordReceiverPlace(prisma, {
          actorUserId: input.actorUserId,
          remittanceId: draft.value.id,
          country: input.destinationCountry,
          city: input.destinationCity,
        });
        if (!recorded) {
          return { status: "invalid" };
        }
      }
      if (quote.remittanceId && quote.remittanceId !== draft.value.id) {
        return { status: "conflict", reason: "quote_used" };
      }
      if (!quote.remittanceId) {
        await prisma.transferQuote.update({
          where: { id: quote.id },
          data: { remittanceId: draft.value.id },
        });
        await prisma.transferCommissionLine.createMany({
          data: [
            { remittanceId: draft.value.id, role: "PLATFORM", amountMinor: quote.platformMinor, status: "EXPECTED" },
            { remittanceId: draft.value.id, role: "SENDING_MAIN_AGENT", amountMinor: quote.sendingMainMinor, status: "EXPECTED" },
            {
              remittanceId: draft.value.id,
              role: "SENDING_SUB_AGENT",
              amountMinor: quote.sendingSubMinor,
              status: "EXPECTED",
              subAgentId: quote.subAgentId,
            },
            { remittanceId: draft.value.id, role: "PAYING_AGENT", amountMinor: quote.payingMinor, status: "EXPECTED" },
          ],
        });
      }
      return draft;
    },
  };
}

function exactChargedRate(
  priced: { offer: { applied: boolean; ruleId: string } | null; promotion: { ruleId: string } | null; base: { source: "default" | "corridor"; ruleId: string } },
  rules: { defaultFee: FeeRule | null; corridorFee: FeeRule | null; promotions: PromotionRule[]; grants: GrantRule[] },
  chosen: GrantRule | null,
): Rate | null {
  if (priced.offer?.applied) {
    return chosen?.rate ?? rules.grants.find((grant) => grant.id === priced.offer?.ruleId)?.rate ?? null;
  }
  if (priced.promotion) {
    return rules.promotions.find((promotion) => promotion.id === priced.promotion?.ruleId)?.rate ?? null;
  }
  return priced.base.source === "corridor" ? rules.corridorFee?.rate ?? null : rules.defaultFee?.rate ?? null;
}

function bestOffer(
  grants: GrantRule[],
  common: {
    fromCountry: string;
    toCountry: string;
    currencyCode: string;
    principalMinor: bigint;
    mainAgentId: string;
    at: Date;
    selector: "operator";
    defaultFee: FeeRule | null;
    corridorFee: FeeRule | null;
    promotions: PromotionRule[];
  },
  chargedFee: bigint,
  chargedGrantId: string | null,
  exponent: number,
): Extract<OperatorQuote, { available: true }>["offer"] {
  let best: { id: string; fee: bigint; percent: string } | null = null;
  for (const grant of grants) {
    if (grant.id === chargedGrantId) {
      continue;
    }
    const trial = quoteFee({ ...common, chosenGrantId: grant.id, chosenGrant: grant });
    if (trial.status !== "priced" || !trial.offer?.applied) {
      continue;
    }
    const fee = BigInt(trial.feeMinor);
    if (fee >= chargedFee) {
      continue;
    }
    if (!best || fee < best.fee || (fee === best.fee && grant.id < best.id)) {
      best = { id: grant.id, fee, percent: trial.chargedPercent };
    }
  }
  if (!best) {
    return null;
  }
  const savings = chargedFee - best.fee;
  return {
    grantId: best.id,
    percent: best.percent,
    savingsMinor: savings.toString(),
    label: `Apply approved ${best.percent}% fee — customer saves ${common.currencyCode} ${formatMajor(savings, exponent)}`,
  };
}

async function publishedRules(prisma: PrismaClient, fromCountry: string, toCountry: string) {
  const currentDefault = await prisma.feeDefaultVersion.findFirst({
    where: { status: "PUBLISHED" },
    orderBy: { versionNumber: "desc" },
  });
  const corridor = await prisma.feeCorridorVersion.findFirst({
    where: { status: "PUBLISHED", fromCountry, toCountry },
    orderBy: { versionNumber: "desc" },
  });
  const promotions = await prisma.feePromotion.findMany({
    where: { status: "PUBLISHED" },
    include: { corridors: true },
  });
  const grants = await prisma.feeAgentGrant.findMany({ where: { status: "PUBLISHED" } });
  return {
    defaultFee: currentDefault
      ? { id: currentDefault.id, rate: { numerator: currentDefault.rateNumerator, denominator: currentDefault.rateDenominator } }
      : null,
    corridorFee: corridor
      ? { id: corridor.id, rate: { numerator: corridor.rateNumerator, denominator: corridor.rateDenominator } }
      : null,
    promotions: promotions.map((row): PromotionRule => ({
      id: row.id,
      title: row.title,
      rate: { numerator: row.rateNumerator, denominator: row.rateDenominator },
      allCorridors: row.allCorridors,
      corridors: row.corridors.map((item) => ({ fromCountry: item.fromCountry.trim(), toCountry: item.toCountry.trim() })),
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    })),
    grants: grants.map((row): GrantRule => ({
      id: row.id,
      mainAgentId: row.mainAgentId,
      fromCountry: row.fromCountry.trim(),
      toCountry: row.toCountry.trim(),
      currencyCode: row.currencyCode.trim(),
      thresholdMinor: row.thresholdMinor,
      rate: { numerator: row.rateNumerator, denominator: row.rateDenominator },
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      allowDelegation: row.allowDelegation,
      published: true,
    })),
  };
}

async function currentPlan(prisma: PrismaClient): Promise<{ id: string; plan: CommissionPlan } | null> {
  const row = await prisma.commissionPlanVersion.findFirst({
    where: { status: "PUBLISHED" },
    orderBy: { versionNumber: "desc" },
  });
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    plan: {
      platformBps: row.platformBps,
      poolBps: row.poolBps,
      sendingSubAgentBps: row.sendingSubAgentBps,
      payingAgentBps: row.payingAgentBps,
    },
  };
}

async function deskContext(prisma: PrismaClient, appUserId: string, membershipId: string) {
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, appUserId, deactivatedAt: null, role: "OPERATOR" },
    select: {
      id: true,
      mainAgentId: true,
      subAgentId: true,
      subAgent: { select: { countryCode: true, deactivatedAt: true } },
      mainAgent: {
        select: {
          deactivatedAt: true,
          sendingCurrencyCode: true,
          sendingCurrency: { select: { minorUnitExponent: true } },
        },
      },
    },
  });
  if (!membership || membership.subAgent.deactivatedAt || membership.mainAgent.deactivatedAt) {
    return null;
  }
  return {
    membershipId: membership.id,
    mainAgentId: membership.mainAgentId,
    subAgentId: membership.subAgentId,
    country: membership.subAgent.countryCode?.trim().toUpperCase() || null,
    currencyCode: membership.mainAgent.sendingCurrencyCode?.trim().toUpperCase() || null,
    exponent: membership.mainAgent.sendingCurrency?.minorUnitExponent ?? null,
  };
}

function planFromPercents(input: {
  platformPercent: string;
  poolPercent: string;
  sendingSubAgentPercent: string;
  payingAgentPercent: string;
}): CommissionPlan | null {
  const platformBps = percentToBps(input.platformPercent);
  const poolBps = percentToBps(input.poolPercent);
  const sendingSubAgentBps = percentToBps(input.sendingSubAgentPercent);
  const payingAgentBps = percentToBps(input.payingAgentPercent);
  if (platformBps === null || poolBps === null || sendingSubAgentBps === null || payingAgentBps === null) {
    return null;
  }
  return { platformBps, poolBps, sendingSubAgentBps, payingAgentBps };
}

async function assignedSubAgentBps(prisma: PrismaClient, subAgentId: string): Promise<number | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ bps: number | string | null }>>`
      SELECT app.sub_agent_commission_bps(${subAgentId}::uuid) AS bps
    `;
    const value = rows[0]?.bps;
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10000) {
      return value;
    }
    if (typeof value === "string" && /^\d+$/.test(value)) {
      const parsed = Number(value);
      return parsed <= 10000 ? parsed : null;
    }
    return null;
  } catch (error) {
    const text = errorText(error);
    if (text.includes("42883") || text.includes("sub_agent_commission_bps")) {
      return null;
    }
    throw error;
  }
}

async function finance(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  const grant = await prisma.platformGrant.findFirst({
    where: { appUserId: actorUserId, role: "PLATFORM_FINANCE" },
  });
  return Boolean(grant);
}

async function callDraft(
  prisma: PrismaClient,
  input: {
    actorUserId: string;
    senderCustomerId: string;
    receiverCustomerId: string;
    sourceAmountMinor: number;
    feeMinor: number;
    idempotencyKey: string;
  },
): Promise<FinanceResult<TransferDraft>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ result: TransferDraft | string }>>`
      SELECT app.transfer_draft(
        ${input.actorUserId}::uuid,
        ${input.senderCustomerId}::uuid,
        ${input.receiverCustomerId}::uuid,
        ${input.sourceAmountMinor}::bigint,
        ${input.feeMinor}::bigint,
        ${input.idempotencyKey}
      ) AS result
    `;
    const value = rows[0]?.result;
    const parsed = typeof value === "string" ? (JSON.parse(value) as TransferDraft) : value;
    if (!parsed) {
      return { status: "invalid" };
    }
    return { status: "ok", value: parsed };
  } catch (error) {
    const mapped = mapFinanceError(error);
    if (mapped) {
      return mapped;
    }
    if (errorText(error).includes("not_found")) {
      return { status: "not_found" };
    }
    return { status: "invalid" };
  }
}
