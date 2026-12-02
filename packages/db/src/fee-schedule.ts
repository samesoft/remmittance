import { Prisma, PrismaClient } from "./generated/prisma/client";
import {
  formatInZone,
  formatPercent,
  isTimezone,
  parsePercent,
  promotionPhase,
  quoteFee,
  zonedLocalToUtc,
  type FeeQuote,
  type FeeSelector,
  type GrantRule,
  type Rate,
} from "./fees";

export type FeeResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "conflict"; reason: string }
  | { status: "invalid"; reason: string };

type CorridorInput = { fromCountry: string; toCountry: string };

export type FeeCatalog = {
  defaults: Array<{
    id: string;
    versionNumber: number;
    percent: string;
    status: string;
    createdById: string;
  }>;
  corridors: Array<{
    id: string;
    fromCountry: string;
    toCountry: string;
    versionNumber: number;
    percent: string;
    status: string;
    createdById: string;
  }>;
  promotions: Array<{
    id: string;
    title: string;
    percent: string;
    allCorridors: boolean;
    corridors: CorridorInput[];
    timezone: string;
    startsAt: string;
    endsAt: string;
    startsLocal: string;
    endsLocal: string;
    phase: string;
    status: string;
    createdById: string;
  }>;
  grants: Array<{
    id: string;
    mainAgentId: string;
    fromCountry: string;
    toCountry: string;
    currencyCode: string;
    thresholdMinor: string;
    percent: string;
    timezone: string;
    startsAt: string;
    endsAt: string;
    startsLocal: string;
    endsLocal: string;
    phase: string;
    allowDelegation: boolean;
    status: string;
    createdById: string;
  }>;
  agents: Array<{ id: string; code: string; name: string }>;
};

export type FeeScheduleRepository = {
  catalog(actorUserId: string): Promise<FeeResult<FeeCatalog>>;
  createDefault(actorUserId: string, percent: string): Promise<FeeResult<{ id: string }>>;
  createCorridor(actorUserId: string, input: CorridorInput & { percent: string }): Promise<FeeResult<{ id: string }>>;
  createPromotion(actorUserId: string, input: {
    title: string;
    percent: string;
    allCorridors: boolean;
    corridors: CorridorInput[];
    timezone: string;
    startsLocal: string;
    endsLocal: string;
  }): Promise<FeeResult<{ id: string }>>;
  createGrant(actorUserId: string, input: {
    mainAgentId: string;
    fromCountry: string;
    toCountry: string;
    currencyCode: string;
    thresholdMinor: number;
    percent: string;
    timezone: string;
    startsLocal: string;
    endsLocal: string;
    allowDelegation: boolean;
  }): Promise<FeeResult<{ id: string }>>;
  publish(actorUserId: string, kind: "default" | "corridor" | "promotion" | "grant", id: string): Promise<FeeResult<{ id: string }>>;
  preview(actorUserId: string, input: {
    fromCountry: string;
    toCountry: string;
    currencyCode: string;
    principalMinor: number;
    mainAgentId: string;
    atLocal: string;
    timezone: string;
    selector: FeeSelector;
    chosenGrantId: string | null;
  }): Promise<FeeResult<FeeQuote>>;
};

export function createFeeSchedule(prisma: PrismaClient): FeeScheduleRepository {
  return {
    async catalog(actorUserId) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const now = new Date();
      const [defaults, corridors, promotions, grants, agents] = await Promise.all([
        prisma.feeDefaultVersion.findMany({ orderBy: { versionNumber: "desc" } }),
        prisma.feeCorridorVersion.findMany({ orderBy: [{ fromCountry: "asc" }, { toCountry: "asc" }, { versionNumber: "desc" }] }),
        prisma.feePromotion.findMany({ include: { corridors: true }, orderBy: { startsAt: "desc" } }),
        prisma.feeAgentGrant.findMany({ orderBy: { startsAt: "desc" } }),
        prisma.mainAgent.findMany({
          where: { deactivatedAt: null },
          select: { id: true, code: true, legalName: true, name: true },
          orderBy: { code: "asc" },
        }),
      ]);
      return {
        status: "ok",
        value: {
          defaults: defaults.map((row) => ({
            id: row.id,
            versionNumber: row.versionNumber,
            percent: formatPercent(rateOf(row)),
            status: row.status,
            createdById: row.createdById,
          })),
          corridors: corridors.map((row) => ({
            id: row.id,
            fromCountry: row.fromCountry.trim(),
            toCountry: row.toCountry.trim(),
            versionNumber: row.versionNumber,
            percent: formatPercent(rateOf(row)),
            status: row.status,
            createdById: row.createdById,
          })),
          promotions: promotions.map((row) => ({
            id: row.id,
            title: row.title,
            percent: formatPercent(rateOf(row)),
            allCorridors: row.allCorridors,
            corridors: row.corridors.map((corridor) => ({
              fromCountry: corridor.fromCountry.trim(),
              toCountry: corridor.toCountry.trim(),
            })),
            timezone: row.timezone,
            startsAt: row.startsAt.toISOString(),
            endsAt: row.endsAt.toISOString(),
            startsLocal: formatInZone(row.startsAt, row.timezone),
            endsLocal: formatInZone(row.endsAt, row.timezone),
            phase: promotionPhase(now, row.startsAt, row.endsAt, row.status === "PUBLISHED"),
            status: row.status,
            createdById: row.createdById,
          })),
          grants: grants.map((row) => ({
            id: row.id,
            mainAgentId: row.mainAgentId,
            fromCountry: row.fromCountry.trim(),
            toCountry: row.toCountry.trim(),
            currencyCode: row.currencyCode.trim(),
            thresholdMinor: row.thresholdMinor.toString(),
            percent: formatPercent(rateOf(row)),
            timezone: row.timezone,
            startsAt: row.startsAt.toISOString(),
            endsAt: row.endsAt.toISOString(),
            startsLocal: formatInZone(row.startsAt, row.timezone),
            endsLocal: formatInZone(row.endsAt, row.timezone),
            phase: promotionPhase(now, row.startsAt, row.endsAt, row.status === "PUBLISHED"),
            allowDelegation: row.allowDelegation,
            status: row.status,
            createdById: row.createdById,
          })),
          agents: agents.map((agent) => ({
            id: agent.id,
            code: agent.code,
            name: agent.legalName?.trim() || agent.name,
          })),
        },
      };
    },

    async createDefault(actorUserId, percent) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rate = parsePercent(percent);
      if (!rate) {
        return { status: "invalid", reason: "percent" };
      }
      const version = await prisma.feeDefaultVersion.aggregate({ _max: { versionNumber: true } });
      try {
        const created = await prisma.feeDefaultVersion.create({
          data: {
            versionNumber: (version._max.versionNumber ?? 0) + 1,
            rateNumerator: rate.numerator,
            rateDenominator: rate.denominator,
            status: "DRAFT",
            createdById: actorUserId,
          },
        });
        await audit(prisma, actorUserId, "fee_default_draft", created.id, { percent: formatPercent(rate) });
        return { status: "ok", value: { id: created.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async createCorridor(actorUserId, input) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rate = parsePercent(input.percent);
      if (!rate) {
        return { status: "invalid", reason: "percent" };
      }
      const version = await prisma.feeCorridorVersion.aggregate({
        where: { fromCountry: input.fromCountry, toCountry: input.toCountry },
        _max: { versionNumber: true },
      });
      try {
        const created = await prisma.feeCorridorVersion.create({
          data: {
            fromCountry: input.fromCountry,
            toCountry: input.toCountry,
            versionNumber: (version._max.versionNumber ?? 0) + 1,
            rateNumerator: rate.numerator,
            rateDenominator: rate.denominator,
            status: "DRAFT",
            createdById: actorUserId,
          },
        });
        await audit(prisma, actorUserId, "fee_corridor_draft", created.id, {
          fromCountry: input.fromCountry,
          toCountry: input.toCountry,
          percent: formatPercent(rate),
        });
        return { status: "ok", value: { id: created.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async createPromotion(actorUserId, input) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rate = parsePercent(input.percent);
      const window = openWindow(input.timezone, input.startsLocal, input.endsLocal);
      if (!rate || !window) {
        return { status: "invalid", reason: rate ? "window" : "percent" };
      }
      if (!input.allCorridors && input.corridors.length === 0) {
        return { status: "invalid", reason: "corridors" };
      }
      try {
        const created = await prisma.feePromotion.create({
          data: {
            title: input.title,
            rateNumerator: rate.numerator,
            rateDenominator: rate.denominator,
            allCorridors: input.allCorridors,
            timezone: input.timezone,
            startsAt: window.startsAt,
            endsAt: window.endsAt,
            status: "DRAFT",
            createdById: actorUserId,
            corridors: input.allCorridors
              ? undefined
              : { create: input.corridors.map((corridor) => ({ fromCountry: corridor.fromCountry, toCountry: corridor.toCountry })) },
          },
        });
        await audit(prisma, actorUserId, "fee_promotion_draft", created.id, { title: input.title, percent: formatPercent(rate) });
        return { status: "ok", value: { id: created.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async createGrant(actorUserId, input) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const rate = parsePercent(input.percent);
      const window = openWindow(input.timezone, input.startsLocal, input.endsLocal);
      if (!rate || !window || !Number.isSafeInteger(input.thresholdMinor) || input.thresholdMinor < 0) {
        return { status: "invalid", reason: rate ? "window" : "percent" };
      }
      const agent = await prisma.mainAgent.findUnique({ where: { id: input.mainAgentId }, select: { id: true } });
      if (!agent) {
        return { status: "not_found" };
      }
      try {
        const created = await prisma.feeAgentGrant.create({
          data: {
            mainAgentId: input.mainAgentId,
            fromCountry: input.fromCountry,
            toCountry: input.toCountry,
            currencyCode: input.currencyCode,
            thresholdMinor: input.thresholdMinor,
            rateNumerator: rate.numerator,
            rateDenominator: rate.denominator,
            timezone: input.timezone,
            startsAt: window.startsAt,
            endsAt: window.endsAt,
            allowDelegation: input.allowDelegation,
            status: "DRAFT",
            createdById: actorUserId,
          },
        });
        await audit(prisma, actorUserId, "fee_grant_draft", created.id, {
          mainAgentId: input.mainAgentId,
          percent: formatPercent(rate),
          thresholdMinor: input.thresholdMinor,
        });
        return { status: "ok", value: { id: created.id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async publish(actorUserId, kind, id) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const current = await findDraft(prisma, kind, id);
      if (!current || current.status !== "DRAFT") {
        return { status: "not_found" };
      }
      if (current.createdById === actorUserId) {
        return { status: "conflict", reason: "own_draft" };
      }
      try {
        await prisma.$transaction(async (tx) => {
          const data = { status: "PUBLISHED", publishedById: actorUserId, publishedAt: new Date() };
          if (kind === "default") {
            await tx.feeDefaultVersion.update({ where: { id }, data });
          } else if (kind === "corridor") {
            await tx.feeCorridorVersion.update({ where: { id }, data });
          } else if (kind === "promotion") {
            await tx.feePromotion.update({ where: { id }, data });
          } else {
            await tx.feeAgentGrant.update({ where: { id }, data });
          }
          await tx.auditEvent.create({
            data: {
              actorUserId,
              action: "fee_schedule_publish",
              entityType: "fee_schedule",
              entityId: id,
              metadata: { kind },
            },
          });
        });
        return { status: "ok", value: { id } };
      } catch (error) {
        return mapError(error);
      }
    },

    async preview(actorUserId, input) {
      if (!(await isFinance(prisma, actorUserId))) {
        return { status: "forbidden" };
      }
      const at = zonedLocalToUtc(input.atLocal, input.timezone);
      if (!at || !Number.isSafeInteger(input.principalMinor) || input.principalMinor <= 0) {
        return { status: "invalid", reason: "preview" };
      }
      const [defaultRow, corridorRow, promotions, grantRow] = await Promise.all([
        prisma.feeDefaultVersion.findFirst({ where: { status: "PUBLISHED" }, orderBy: { versionNumber: "desc" } }),
        prisma.feeCorridorVersion.findFirst({
          where: { status: "PUBLISHED", fromCountry: input.fromCountry, toCountry: input.toCountry },
          orderBy: { versionNumber: "desc" },
        }),
        prisma.feePromotion.findMany({ where: { status: "PUBLISHED" }, include: { corridors: true } }),
        input.chosenGrantId
          ? prisma.feeAgentGrant.findUnique({ where: { id: input.chosenGrantId } })
          : Promise.resolve(null),
      ]);
      const chosenGrant: GrantRule | null = grantRow
        ? {
            id: grantRow.id,
            rate: rateOf(grantRow),
            mainAgentId: grantRow.mainAgentId,
            fromCountry: grantRow.fromCountry.trim(),
            toCountry: grantRow.toCountry.trim(),
            currencyCode: grantRow.currencyCode.trim(),
            thresholdMinor: grantRow.thresholdMinor,
            startsAt: grantRow.startsAt,
            endsAt: grantRow.endsAt,
            allowDelegation: grantRow.allowDelegation,
            published: grantRow.status === "PUBLISHED",
          }
        : null;
      return {
        status: "ok",
        value: quoteFee({
          fromCountry: input.fromCountry,
          toCountry: input.toCountry,
          currencyCode: input.currencyCode,
          principalMinor: BigInt(input.principalMinor),
          mainAgentId: input.mainAgentId,
          at,
          selector: input.selector,
          defaultFee: defaultRow ? { id: defaultRow.id, rate: rateOf(defaultRow) } : null,
          corridorFee: corridorRow ? { id: corridorRow.id, rate: rateOf(corridorRow) } : null,
          promotions: promotions.map((row) => ({
            id: row.id,
            title: row.title,
            rate: rateOf(row),
            allCorridors: row.allCorridors,
            corridors: row.corridors.map((corridor) => ({
              fromCountry: corridor.fromCountry.trim(),
              toCountry: corridor.toCountry.trim(),
            })),
            startsAt: row.startsAt,
            endsAt: row.endsAt,
          })),
          chosenGrantId: input.chosenGrantId,
          chosenGrant,
        }),
      };
    },
  };
}

function rateOf(row: { rateNumerator: number; rateDenominator: number }): Rate {
  return { numerator: row.rateNumerator, denominator: row.rateDenominator };
}

function openWindow(timezone: string, startsLocal: string, endsLocal: string): { startsAt: Date; endsAt: Date } | null {
  if (!isTimezone(timezone)) {
    return null;
  }
  const startsAt = zonedLocalToUtc(startsLocal, timezone);
  const endsAt = zonedLocalToUtc(endsLocal, timezone);
  if (!startsAt || !endsAt || endsAt <= startsAt) {
    return null;
  }
  return { startsAt, endsAt };
}

async function findDraft(
  prisma: PrismaClient,
  kind: "default" | "corridor" | "promotion" | "grant",
  id: string,
): Promise<{ createdById: string; status: string } | null> {
  if (kind === "default") {
    return prisma.feeDefaultVersion.findUnique({ where: { id }, select: { createdById: true, status: true } });
  }
  if (kind === "corridor") {
    return prisma.feeCorridorVersion.findUnique({ where: { id }, select: { createdById: true, status: true } });
  }
  if (kind === "promotion") {
    return prisma.feePromotion.findUnique({ where: { id }, select: { createdById: true, status: true } });
  }
  return prisma.feeAgentGrant.findUnique({ where: { id }, select: { createdById: true, status: true } });
}

async function isFinance(prisma: PrismaClient, actorUserId: string): Promise<boolean> {
  const grant = await prisma.platformGrant.findFirst({
    where: { appUserId: actorUserId, role: "PLATFORM_FINANCE" },
    select: { id: true },
  });
  return grant !== null;
}

async function audit(prisma: PrismaClient, actorUserId: string, action: string, entityId: string, metadata: Prisma.InputJsonObject): Promise<void> {
  await prisma.auditEvent.create({
    data: { actorUserId, action, entityType: "fee_schedule", entityId, metadata },
  });
}

function mapError(error: unknown): FeeResult<never> {
  const text = error instanceof Error ? error.message : "";
  if (text.includes("immutable")) {
    return { status: "conflict", reason: "immutable" };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return { status: "conflict", reason: "draft_exists" };
  }
  throw error;
}
