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
export function useCityCatalog(token: string, countryCode: string): CatalogCity[] {
  const [cities, setCities] = useState<CatalogCity[]>([]);

  useEffect(() => {
    const country = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
      setCities([]);
      return;
    }
    if (entryPreview) {
      setCities(previewCities.filter((city) => city.countryCode === country));
      return;
    }
    if (!token) {
      return;
    }
    let cancel = false;
    void apiRequest<CatalogCity[]>(`/cities?country=${country}`, token).then((result) => {
      if (!cancel) {
        setCities(result.ok ? result.data : []);
      }
    });
    return () => {
      cancel = true;
    };
  }, [token, countryCode]);

  return cities;
}
