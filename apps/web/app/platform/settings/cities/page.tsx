"use client";

import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../../lib/api";
import type { CatalogCity } from "../../../lib/city-catalog";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";

const previewSaved: CatalogCity[] = [
  { id: "preview-nairobi", countryCode: "KE", name: "Nairobi", timezone: "Africa/Nairobi" },
  { id: "preview-new-york", countryCode: "US", name: "New York", timezone: "America/New_York" },
];

export default function CitiesPage() {
  const session = useSession();
  const countries = useCountryCatalog(session.token);
  const zones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["UTC"]), []);
  const [saved, setSaved] = useState<CatalogCity[]>(entryPreview ? previewSaved : []);
  const [countryCode, setCountryCode] = useState("");
  const [name, setName] = useState("");
  const [zoneQuery, setZoneQuery] = useState("");
  const [timezone, setTimezone] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const shownZones = zones.filter((zone) => zone.toLowerCase().includes(zoneQuery.trim().toLowerCase()));

  function load(): void {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<CatalogCity[]>("/cities", session.token).then((result) => {
      if (!result.ok) {
        setError(cityError(result.error, "load"));
        return;
      }
      setSaved(result.data);
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [session.token]);

  async function addCity(): Promise<void> {
    setNotice("");
    setError("");
    const city = name.trim().replace(/\s+/g, " ");
    if (!countryCode || !city || !timezone) {
      setError("Choose a country, type the city name, and choose its timezone.");
      return;
    }
    if (saved.some((item) => item.countryCode === countryCode && item.name.toLowerCase() === city.toLowerCase())) {
      setError("That city is already saved for this country.");
      return;
    }
    if (entryPreview) {
      const id = `preview-${countryCode}-${city}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      setSaved((current) => [...current, { id, countryCode, name: city, timezone }].sort((left, right) => left.name.localeCompare(right.name)));
      setName("");
      setNotice("This preview does not save the city.");
      return;
    }
    setPending(true);
    const result = await apiRequest<CatalogCity>("/cities", session.token, {
      method: "POST",
      body: JSON.stringify({ countryCode, name: city, timezone }),
    });
    setPending(false);
    if (!result.ok) {
      setError(cityError(result.error, "add"));
      return;
    }
    setName("");
    setNotice(`${result.data.name} was added. Its timezone is ${result.data.timezone}.`);
    load();
  }

  async function removeCity(item: CatalogCity): Promise<void> {
    setNotice("");
    setError("");
    if (entryPreview) {
      setSaved((current) => current.filter((city) => city.id !== item.id));
      setNotice("This preview does not remove the city.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ id: string }>(`/cities/${item.id}`, session.token, { method: "DELETE" });
    setPending(false);
    if (!result.ok) {
      setError(cityError(result.error, "remove"));
      return;
    }
    setNotice(`${item.name} was removed. Saved sending rules keep the timezone they already have.`);
    load();
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Cities"
          description="Choose a country from the country table, type the city name, and set its timezone. Sending rules use that timezone. Adding a city does not move money."
        />
      }
    >
      <div className="ui-form ui-exchange">
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
        <label title="The country this city belongs to. Add the country on the Countries page first.">
          Country
          <span className="ui-field-tip">The country this city belongs to. Add the country on the Countries page first.</span>
          <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
            <option value="">Choose</option>
            {countries.map((country) => (
              <option key={country.code} value={country.code}>{country.name}</option>
            ))}
          </select>
        </label>
        <label title="The city name as staff should see it. Nairobi and nairobi are the same city.">
          City name
          <span className="ui-field-tip">The city name as staff should see it. Nairobi and nairobi are the same city.</span>
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label title="Type part of a timezone name, such as Nairobi or New York, to shorten the list.">
          Find a timezone
          <span className="ui-field-tip">Type part of a timezone name, such as Nairobi or New York, to shorten the list.</span>
          <input value={zoneQuery} onChange={(event) => setZoneQuery(event.target.value)} />
        </label>
        <label title="The timezone for this city. A sending rule copies it when this city is selected.">
          Timezone
          <span className="ui-field-tip">The timezone for this city. A sending rule copies it when this city is selected.</span>
          <select value={timezone} onChange={(event) => setTimezone(event.target.value)}>
            <option value="">Choose</option>
            {(shownZones.includes(timezone) || timezone.length === 0 ? shownZones : [timezone, ...shownZones]).map((zone) => (
              <option key={zone} value={zone}>{zone}</option>
            ))}
          </select>
        </label>
        <Button disabled={pending} onClick={() => void addCity()}>
          {pending ? "Saving..." : "Add city"}
        </Button>
        {saved.length === 0 ? <p>No cities have been added yet.</p> : null}
        {saved.length > 0 ? (
          <table className="ui-table">
            <thead>
              <tr>
                <th>City</th>
                <th>Country</th>
                <th>Timezone</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {saved.map((city) => (
                <tr key={city.id}>
                  <td>{city.name}</td>
                  <td>{countries.find((country) => country.code === city.countryCode)?.name ?? city.countryCode}</td>
                  <td>{city.timezone}</td>
                  <td>
                    <Button variant="secondary" disabled={pending} onClick={() => void removeCity(city)}>
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </FormPage>
  );
}

function cityError(code: string, action: "load" | "add" | "remove"): string {
  if (code === "conflict") {
    return "That city is already saved for this country.";
  }
  if (code === "not_ready") {
    return "The city table is not ready because the server has not been updated yet.";
  }
  if (code === "forbidden") {
    return "A platform administrator manages this table.";
  }
  if (code === "invalid_request") {
    return "Choose a country from the country table, type a city name, and choose a timezone.";
  }
  if (action === "load") {
    return "The city table could not be loaded.";
  }
  if (action === "remove") {
    return "The city could not be removed.";
  }
  return "The city could not be added.";
}
