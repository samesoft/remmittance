import type { PrismaClient } from "./generated/prisma/client";

export async function receiverPlaceIsListed(prisma: PrismaClient, country: string, city: string): Promise<boolean> {
  const code = country.trim().toUpperCase();
  const name = city.trim();
  if (!/^[A-Z]{2}$/.test(code) || name.length < 1 || name.length > 80) {
    return false;
  }
  const rows = await prisma.$queryRaw<Array<{ ok: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM app.country_catalog WHERE btrim(code) = ${code}
    ) AND EXISTS (
      SELECT 1 FROM app.city_catalog
      WHERE btrim(country_code) = ${code} AND btrim(name) = ${name}
    ) AS ok
  `;
  return rows[0]?.ok === true;
}

export async function recordReceiverPlace(
  prisma: PrismaClient,
  input: { actorUserId: string; remittanceId: string; country: string; city: string },
): Promise<boolean> {
  const country = input.country.trim().toUpperCase();
  const city = input.city.trim();
  if (!/^[A-Z]{2}$/.test(country) || city.length < 1 || city.length > 80) {
    return false;
  }
  const updated = await prisma.$executeRaw`
    WITH allow AS (
      SELECT set_config('remit.transfer_terms', 'on', true) AS ok
    )
    UPDATE app.remittances r
    SET destination_country = ${country},
        destination_city = ${city}
    FROM allow
    WHERE r.id = ${input.remittanceId}::uuid
      AND r.actor_user_id = ${input.actorUserId}::uuid
      AND r.status = 'DRAFT'
      AND (r.destination_country IS NULL OR btrim(r.destination_country) = ${country})
      AND (r.destination_city IS NULL OR btrim(r.destination_city) = ${city})
      AND EXISTS (
        SELECT 1 FROM app.country_catalog WHERE btrim(code) = ${country}
      )
      AND EXISTS (
        SELECT 1 FROM app.city_catalog
        WHERE btrim(country_code) = ${country} AND btrim(name) = ${city}
      )
  `;
  return updated > 0;
}
