"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import { entryPreview } from "../ui/preview-principals";

export type CatalogCity = {
  id: string;
  countryCode: string;
  name: string;
  timezone: string;
};

const previewCities: CatalogCity[] = [
  { id: "preview-nairobi", countryCode: "KE", name: "Nairobi", timezone: "Africa/Nairobi" },
  { id: "preview-mombasa", countryCode: "KE", name: "Mombasa", timezone: "Africa/Nairobi" },
  { id: "preview-new-york", countryCode: "US", name: "New York", timezone: "America/New_York" },
  { id: "preview-chicago", countryCode: "US", name: "Chicago", timezone: "America/Chicago" },
];

/** Cities saved for one country. Preview uses a small sample so the form can be tried. */
export function useCityCatalog(token: string, countryCode: string): { cities: CatalogCity[]; ready: boolean } {
  const [loaded, setLoaded] = useState<{ country: string; cities: CatalogCity[]; ready: boolean }>({
    country: "",
    cities: [],
    ready: false,
  });

  useEffect(() => {
    const country = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
      setLoaded({ country: "", cities: [], ready: false });
      return;
    }
    if (entryPreview) {
      setLoaded({
        country,
        cities: previewCities.filter((city) => city.countryCode === country),
        ready: true,
      });
      return;
    }
    if (!token) {
      setLoaded({ country, cities: [], ready: false });
      return;
    }
    let cancel = false;
    setLoaded({ country, cities: [], ready: false });
    void apiRequest<CatalogCity[]>(`/cities?country=${country}`, token).then((result) => {
      if (!cancel) {
        setLoaded({ country, cities: result.ok ? result.data : [], ready: true });
      }
    });
    return () => {
      cancel = true;
    };
  }, [token, countryCode]);

  const current = countryCode.trim().toUpperCase();
  if (loaded.country !== current) {
    return { cities: [], ready: false };
  }
  return { cities: loaded.cities, ready: loaded.ready };
}
