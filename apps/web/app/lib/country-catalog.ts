"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import { countryOptions, type CountryOption } from "./countries";
import { entryPreview } from "../ui/preview-principals";

/** Countries a platform administrator has added. Preview keeps the full list. */
export function useCountryCatalog(token: string): CountryOption[] {
  const [countries, setCountries] = useState<CountryOption[]>(entryPreview ? countryOptions() : []);

  useEffect(() => {
    if (entryPreview || !token) {
      return;
    }
    let cancel = false;
    void apiRequest<CountryOption[]>("/countries", token).then((result) => {
      if (!cancel && result.ok) {
        setCountries(result.data);
      }
    });
    return () => {
      cancel = true;
    };
  }, [token]);

  return countries;
}

/** Keep a saved country visible when it is no longer in the table. */
export function withSelectedCountry(countries: CountryOption[], selected: string | null | undefined): CountryOption[] {
  const code = selected?.trim().toUpperCase() ?? "";
  if (!/^[A-Z]{2}$/.test(code) || countries.some((country) => country.code === code)) {
    return countries;
  }
  const name = countryOptions().find((country) => country.code === code)?.name ?? code;
  return [...countries, { code, name }];
}
