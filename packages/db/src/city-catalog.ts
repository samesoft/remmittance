import { isSelectableCountryCode, timezonesForCountry } from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";

export type CatalogCity = {
  id: string;
  countryCode: string;
  name: string;
  timezone: string;
};

export type CityCatalogResult<T> =
  | { status: "ok"; value: T }
  | { status: "conflict" }
  | { status: "not_found" }
  | { status: "not_ready" }
  | { status: "invalid" };

export type CityCatalogRepository = {
  list(countryCode?: string): Promise<CityCatalogResult<CatalogCity[]>>;
  add(actorUserId: string, countryCode: string, name: string, timezone: string): Promise<CityCatalogResult<CatalogCity>>;
  remove(id: string): Promise<CityCatalogResult<{ id: string }>>;
};

/** A city name as it is stored. Blank and oversized names are rejected. */
export function cityName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 80) {
    return null;
  }
  return name;
}

/** An IANA timezone name. Anything else is rejected. */
export function knownTimezone(value: string): string | null {
  const zone = value.trim();
  if (zone.length < 1 || zone.length > 64 || typeof Intl.supportedValuesOf !== "function") {
    return null;
  }
  return Intl.supportedValuesOf("timeZone").includes(zone) ? zone : null;
}

export function createCityCatalog(prisma: PrismaClient): CityCatalogRepository {
  return {
    async list(countryCode) {
      const country = countryCode?.trim().toUpperCase() ?? "";
      if (country && !isSelectableCountryCode(country)) {
        return { status: "invalid" };
      }
      try {
        const rows = country
          ? await prisma.$queryRaw<CatalogCity[]>(Prisma.sql`
              SELECT id::text AS id, country_code AS "countryCode", btrim(name) AS name, timezone
              FROM app.city_catalog
              WHERE country_code = ${country}
              ORDER BY name
            `)
          : await prisma.$queryRaw<CatalogCity[]>(Prisma.sql`
              SELECT id::text AS id, country_code AS "countryCode", btrim(name) AS name, timezone
              FROM app.city_catalog
              ORDER BY country_code, name
            `);
        return { status: "ok", value: rows.map(present) };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        throw error;
      }
    },
    async add(actorUserId, countryCode, name, timezone) {
      const country = countryCode.trim().toUpperCase();
      const storedName = cityName(name);
      const zone = knownTimezone(timezone);
      if (!isSelectableCountryCode(country) || !storedName || !zone || !timezonesForCountry(country).includes(zone)) {
        return { status: "invalid" };
      }
      try {
        const countryRow = await prisma.$queryRaw<Array<{ code: string }>>(Prisma.sql`
          SELECT code FROM app.country_catalog WHERE code = ${country}
        `);
        if (countryRow.length === 0) {
          return { status: "invalid" };
        }
        const existing = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id::text AS id
          FROM app.city_catalog
          WHERE country_code = ${country} AND lower(btrim(name)) = lower(${storedName})
        `);
        if (existing.length > 0) {
          return { status: "conflict" };
        }
        const inserted = await prisma.$queryRaw<CatalogCity[]>(Prisma.sql`
          INSERT INTO app.city_catalog (country_code, name, timezone, created_by)
          VALUES (${country}, ${storedName}, ${zone}, ${actorUserId}::uuid)
          RETURNING id::text AS id, country_code AS "countryCode", btrim(name) AS name, timezone
        `);
        const row = inserted[0];
        if (!row) {
          return { status: "invalid" };
        }
        return { status: "ok", value: present(row) };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        if (duplicateCity(error)) {
          return { status: "conflict" };
        }
        throw error;
      }
    },
    async remove(id) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        return { status: "invalid" };
      }
      try {
        const removed = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          DELETE FROM app.city_catalog
          WHERE id = ${id}::uuid
          RETURNING id::text AS id
        `);
        const row = removed[0];
        if (!row) {
          return { status: "not_found" };
        }
        return { status: "ok", value: { id: row.id } };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        throw error;
      }
    },
  };
}

/** The city row for a country and city name, including the timezone stored on that city. */
export async function catalogCity(
  prisma: PrismaClient,
  countryCode: string,
  locality: string,
): Promise<{ name: string; timezone: string } | null> {
  const country = countryCode.trim().toUpperCase();
  const storedName = cityName(locality);
  if (!isSelectableCountryCode(country) || !storedName) {
    return null;
  }
  try {
    const rows = await prisma.$queryRaw<Array<{ name: string; timezone: string }>>(Prisma.sql`
      SELECT btrim(name) AS name, timezone
      FROM app.city_catalog
      WHERE country_code = ${country} AND lower(btrim(name)) = lower(${storedName})
    `);
    const row = rows[0];
    if (!row?.timezone) {
      return null;
    }
    return { name: row.name, timezone: row.timezone };
  } catch (error) {
    if (missingTable(error)) {
      return null;
    }
    throw error;
  }
}

function present(row: CatalogCity): CatalogCity {
  return {
    id: row.id,
    countryCode: row.countryCode.trim(),
    name: row.name,
    timezone: row.timezone,
  };
}

function missingTable(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("42P01") || text.includes("city_catalog");
}

function duplicateCity(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("23505") || text.includes("city_catalog_country_name");
}
