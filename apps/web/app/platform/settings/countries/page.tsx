"use client";

import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { countryOptions, type CountryOption } from "../../../lib/countries";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";

export default function CountriesPage() {
  const session = useSession();
  const allCountries = useMemo(() => countryOptions(), []);
  const [saved, setSaved] = useState<CountryOption[]>(entryPreview ? [{ code: "KE", name: "Kenya" }, { code: "US", name: "United States" }] : []);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const available = allCountries.filter((country) => !saved.some((item) => item.code === country.code));

  function load(): void {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<CountryOption[]>("/countries", session.token).then((result) => {
      if (!result.ok) {
        setError(countryError(result.error, "load"));
        return;
      }
      setSaved(result.data);
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [session.token]);

  async function addCountry(): Promise<void> {
    setNotice("");
    setError("");
    if (!code) {
      return;
    }
    if (entryPreview) {
      const chosen = allCountries.find((country) => country.code === code);
      if (chosen) {
        setSaved((current) => [...current, chosen].sort((left, right) => left.name.localeCompare(right.name)));
        setCode("");
        setNotice("This preview does not save the country.");
      }
      return;
    }
    setPending(true);
    const result = await apiRequest<CountryOption>("/countries", session.token, {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    setPending(false);
    if (!result.ok) {
      setError(countryError(result.error, "add"));
      return;
    }
    setCode("");
    setNotice(`${result.data.name} was added.`);
    load();
  }

  async function removeCountry(item: CountryOption): Promise<void> {
    setNotice("");
    setError("");
    if (entryPreview) {
      setSaved((current) => current.filter((country) => country.code !== item.code));
      setNotice("This preview does not remove the country.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ code: string }>(`/countries/${item.code}`, session.token, { method: "DELETE" });
    setPending(false);
    if (!result.ok) {
      setError(countryError(result.error, "remove"));
      return;
    }
    setNotice(`${item.name} was removed from the list. Existing records keep that country.`);
    load();
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Countries"
          description="Choose a country from the full list and add it here. Sending rules, fees, agent setup, intake, and transfers load this table. Adding a country does not move money."
        />
      }
    >
      <div className="ui-form ui-exchange">
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
        <label>
          Country
          <select value={code} onChange={(event) => setCode(event.target.value)}>
            <option value="">Choose</option>
            {available.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </select>
        </label>
        <Button pending={pending} disabled={pending || code.length === 0} onClick={() => void addCountry()}>
          {pending ? "Saving..." : "Add country"}
        </Button>
        {saved.length === 0 ? <p>No countries have been added yet.</p> : null}
        {saved.length > 0 ? (
          <table className="ui-table">
            <thead>
              <tr>
                <th>Country</th>
                <th>Code</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {saved.map((country) => (
                <tr key={country.code}>
                  <td>{country.name}</td>
                  <td>{country.code}</td>
                  <td>
                    <Button variant="secondary" disabled={pending} onClick={() => void removeCountry(country)}>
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

function countryError(code: string, action: "load" | "add" | "remove"): string {
  if (code === "in_use") {
    return "Remove this country's cities before removing the country.";
  }
  if (code === "conflict") {
    return "That country is already in the table.";
  }
  if (code === "not_ready") {
    return "The country table is not ready because the server has not been updated yet.";
  }
  if (code === "forbidden") {
    return "A platform administrator manages this table.";
  }
  if (action === "load") {
    return "The country table could not be loaded.";
  }
  if (action === "remove") {
    return "The country could not be removed.";
  }
  return "The country could not be added.";
}
