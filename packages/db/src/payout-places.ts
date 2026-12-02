export type AgentPlace = {
  country: string | null;
  city: string | null;
};

export type PayoutCountry = {
  code: string;
  cities: string[];
};

export function payoutPlaces(rows: AgentPlace[]): PayoutCountry[] {
  const byCountry = new Map<string, Set<string>>();
  for (const row of rows) {
    const country = row.country?.trim().toUpperCase() ?? "";
    if (!/^[A-Z]{2}$/.test(country)) {
      continue;
    }
    const cities = byCountry.get(country) ?? new Set<string>();
    const city = row.city?.trim() ?? "";
    if (city) {
      cities.add(city);
    }
    byCountry.set(country, cities);
  }
  return [...byCountry.entries()]
    .map(([code, cities]) => ({
      code,
      cities: [...cities].sort((left, right) => left.localeCompare(right)),
    }))
    .sort((left, right) => left.code.localeCompare(right.code));
}
