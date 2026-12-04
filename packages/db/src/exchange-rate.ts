import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { currencyForCountry, usdRateLocked } from "./country-currency";

const scale = 1_000_000n;
const oneUsd = scale;

export type ExchangeSetting = {
  operatingCountry: string | null;
  currencyCode: string | null;
  locked: boolean;
  rate: string | null;
};

export type ExchangeResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "not_ready" }
  | { status: "invalid"; reason: string };

export type ExchangeRepository = {
  read(actorUserId: string, mainAgentId: string): Promise<ExchangeResult<ExchangeSetting>>;
  set(actorUserId: string, mainAgentId: string, rate: string): Promise<ExchangeResult<ExchangeSetting>>;
};

/** Local currency units per 1 USD, scaled by 1_000_000. Zero and more than six decimals are rejected. */
export function parseExchangeRate(input: string): bigint | null {
  const text = input.trim();
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(text)) {
    return null;
  }
  const [whole, fraction = ""] = text.split(".");
  if (!whole) {
    return null;
  }
  const scaled = BigInt(whole) * scale + BigInt((fraction + "000000").slice(0, 6));
  if (scaled <= 0n) {
    return null;
  }
  return scaled;
}

export function formatExchangeRate(scaled: bigint): string {
  const whole = scaled / scale;
  const fraction = (scaled % scale).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toString()}.${fraction.length < 2 ? fraction.padEnd(2, "0") : fraction}`;
}

/** Pull one currency's decimal from an exchange-rate JSON document. Does not invent a missing rate. */
export function quoteFromRateTable(text: string, currency: string): string | null {
  if (!/"result"\s*:\s*"success"/.test(text)) {
    return null;
  }
  const match = text.match(new RegExp(`"${currency}"\\s*:\\s*(\\d{1,7}(?:\\.\\d+)?)`));
  const raw = match?.[1];
  if (!raw) {
    return null;
  }
  const scaled = scaleQuote(raw);
  return scaled === null ? null : formatExchangeRate(scaled);
}

function scaleQuote(raw: string): bigint | null {
  const [whole, fraction = ""] = raw.split(".");
  if (!whole || !/^\d{1,7}$/.test(whole)) {
    return null;
  }
  const digits = (fraction + "0000000").slice(0, 7);
  const head = digits.slice(0, 6);
  const round = digits[6] ?? "0";
  let scaled = BigInt(whole) * scale + BigInt(head.padEnd(6, "0"));
  if (round >= "5") {
    scaled += 1n;
  }
  return scaled > 0n ? scaled : null;
}

export function createExchangeRates(prisma: PrismaClient): ExchangeRepository {
  return {
    async read(actorUserId, mainAgentId) {
      return load(prisma, actorUserId, mainAgentId);
    },
    async set(actorUserId, mainAgentId, rate) {
      const current = await load(prisma, actorUserId, mainAgentId);
      if (current.status !== "ok") {
        return current;
      }
      if (!current.value.currencyCode) {
        return { status: "invalid", reason: current.value.operatingCountry ? "currency" : "operating_country" };
      }
      const scaled = current.value.locked ? oneUsd : parseExchangeRate(rate);
      if (scaled === null) {
        return { status: "invalid", reason: "rate" };
      }
      if (current.value.locked && scaled !== oneUsd) {
        return { status: "invalid", reason: "locked" };
      }
      try {
        await prisma.$executeRaw(Prisma.sql`
          UPDATE app.main_agents
          SET exchange_rate_scaled = ${scaled.toString()}::bigint,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ${mainAgentId}::uuid
        `);
        await prisma.auditEvent.create({
          data: {
            mainAgentId,
            actorUserId,
            action: "exchange_rate.set",
            entityType: "main_agent",
            entityId: mainAgentId,
            metadata: { currencyCode: current.value.currencyCode, rate: formatExchangeRate(scaled) },
          },
        });
      } catch (error) {
        if (missingColumn(error)) {
          return { status: "not_ready" };
        }
        throw error;
      }
      return load(prisma, actorUserId, mainAgentId);
    },
  };
}

async function load(prisma: PrismaClient, actorUserId: string, mainAgentId: string): Promise<ExchangeResult<ExchangeSetting>> {
  try {
    const allowed = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT m.id
      FROM app.memberships m
      WHERE m.main_agent_id = ${mainAgentId}::uuid
        AND m.app_user_id = ${actorUserId}::uuid
        AND m.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
        AND m.access_status = 'ACTIVE'
        AND m.deactivated_at IS NULL
      LIMIT 1
    `);
    if (allowed.length === 0) {
      return { status: "forbidden" };
    }
    const rows = await prisma.$queryRaw<Array<{ country: string | null; scaled: string | null }>>(Prisma.sql`
      SELECT btrim(operating_country) AS country,
             exchange_rate_scaled::text AS scaled
      FROM app.main_agents
      WHERE id = ${mainAgentId}::uuid
        AND deactivated_at IS NULL
    `);
    const row = rows[0];
    if (!row) {
      return { status: "not_found" };
    }
    const currencyCode = currencyForCountry(row.country);
    const locked = usdRateLocked(currencyCode);
    const stored = row.scaled ? BigInt(row.scaled) : null;
    return {
      status: "ok",
      value: {
        operatingCountry: row.country,
        currencyCode,
        locked,
        rate: locked ? formatExchangeRate(oneUsd) : stored && stored > 0n ? formatExchangeRate(stored) : null,
      },
    };
  } catch (error) {
    if (missingColumn(error)) {
      return { status: "not_ready" };
    }
    throw error;
  }
}

function missingColumn(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("42703") || text.includes("exchange_rate_scaled");
}
