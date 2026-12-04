import { isSelectableCountryCode } from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";

export type CatalogCountry = { code: string; name: string };

export type CountryCatalogResult<T> =
  | { status: "ok"; value: T }
  | { status: "conflict" }
  | { status: "not_found" }
  | { status: "not_ready" }
  | { status: "invalid" }
  | { status: "in_use" };

export type CountryCatalogRepository = {
  list(): Promise<CountryCatalogResult<CatalogCountry[]>>;
  add(actorUserId: string, code: string): Promise<CountryCatalogResult<CatalogCountry>>;
  remove(code: string): Promise<CountryCatalogResult<{ code: string }>>;
};

/** English name of a real region code. An unknown code has no name. */
export function knownCountryName(code: string): string | null {
  const normalized = code.trim().toUpperCase();
  if (!isSelectableCountryCode(normalized)) {
    return null;
  }
  const name = new Intl.DisplayNames(["en"], { type: "region" }).of(normalized);
  if (!name || name === normalized || name === "Unknown Region") {
    return null;
  }
  return name;
}

export function createCountryCatalog(prisma: PrismaClient): CountryCatalogRepository {
  return {
    async list() {
      try {
        const rows = await prisma.$queryRaw<CatalogCountry[]>(Prisma.sql`
          SELECT code, btrim(name) AS name
          FROM app.country_catalog
          ORDER BY name
        `);
        return { status: "ok", value: rows.map((row) => ({ code: row.code.trim(), name: row.name })) };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        throw error;
      }
    },
    async add(actorUserId, code) {
      const name = knownCountryName(code);
      if (!name) {
        return { status: "invalid" };
      }
      const normalized = code.trim().toUpperCase();
      try {
        const inserted = await prisma.$queryRaw<CatalogCountry[]>(Prisma.sql`
          INSERT INTO app.country_catalog (code, name, created_by)
          VALUES (${normalized}, ${name}, ${actorUserId}::uuid)
          ON CONFLICT (code) DO NOTHING
          RETURNING code, btrim(name) AS name
        `);
        const row = inserted[0];
        if (!row) {
          return { status: "conflict" };
        }
        return { status: "ok", value: { code: row.code.trim(), name: row.name } };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        throw error;
      }
    },
    async remove(code) {
      const normalized = code.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(normalized)) {
        return { status: "invalid" };
      }
      try {
        const removed = await prisma.$queryRaw<Array<{ code: string }>>(Prisma.sql`
          DELETE FROM app.country_catalog
          WHERE code = ${normalized}
          RETURNING code
        `);
        if (removed.length === 0) {
          return { status: "not_found" };
        }
        return { status: "ok", value: { code: normalized } };
      } catch (error) {
        if (missingTable(error)) {
          return { status: "not_ready" };
        }
        if (countryInUse(error)) {
          return { status: "in_use" };
        }
        throw error;
      }
    },
  };
}

function missingTable(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("42P01") || text.includes("country_catalog");
}

function countryInUse(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("23503") || text.includes("city_catalog_country");
}
