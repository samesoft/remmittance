"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";

type Ceiling = {
  countryCode: string;
  countryName: string;
  percent: string;
};

const previewCeilings: Ceiling[] = [{ countryCode: "KE", countryName: "Kenya", percent: "25" }];

export default function SubAgentCommissionPage() {
  const session = useSession();
  const countries = useCountryCatalog(session.token);
  const allowed =
    session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true ||
    session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const [ceilings, setCeilings] = useState<Ceiling[]>(entryPreview ? previewCeilings : []);
  const [countryCode, setCountryCode] = useState("");
  const [percent, setPercent] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function load(): void {
    if (entryPreview || !session.token || !allowed) {
      return;
    }
    void apiRequest<{ ceilings: Ceiling[] }>("/platform/sub-agent-commission-ceilings", session.token).then((result) => {
      if (!result.ok) {
        setError(ceilingError(result.error));
        return;
      }
      setCeilings(result.data.ceilings);
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [session.token, allowed]);

  useEffect(() => {
    if (!countryCode && countries[0]) {
      setCountryCode(countries[0].code);
    }
  }, [countries, countryCode]);

  async function save(): Promise<void> {
    setNotice("");
    setError("");
    if (!countryCode || percent.trim().length === 0) {
      setError("Choose a country and enter the maximum percent.");
      return;
    }
    if (entryPreview) {
      const name = countries.find((country) => country.code === countryCode)?.name ?? countryCode;
      setCeilings((current) => {
        const next = current.filter((row) => row.countryCode !== countryCode);
        next.push({ countryCode, countryName: name, percent: percent.trim() });
        return next.sort((left, right) => left.countryName.localeCompare(right.countryName));
      });
      setPercent("");
      setNotice("This preview does not save the maximum.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ ceilings: Ceiling[] }>("/platform/sub-agent-commission-ceilings", session.token, {
      method: "PUT",
      body: JSON.stringify({ countryCode, percent: percent.trim() }),
    });
    setPending(false);
    if (!result.ok) {
      setError(ceilingError(result.error));
      return;
    }
    setCeilings(result.data.ceilings);
    setPercent("");
    setNotice("The maximum for this country was saved. It does not pay anyone.");
  }

  async function remove(row: Ceiling): Promise<void> {
    setNotice("");
    setError("");
    if (entryPreview) {
      setCeilings((current) => current.filter((item) => item.countryCode !== row.countryCode));
      setNotice("This preview does not remove the maximum.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ ceilings: Ceiling[] }>(
      `/platform/sub-agent-commission-ceilings/${row.countryCode}`,
      session.token,
      { method: "DELETE" },
    );
    setPending(false);
    if (!result.ok) {
      setError(ceilingError(result.error));
      return;
    }
    setCeilings(result.data.ceilings);
    setNotice(`${row.countryName} no longer has a maximum. A commission already given to a branch stays until the main agent changes it.`);
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Sub-agent commission"
          description="A platform administrator or platform finance user sets the maximum percent of the sending pool that a main agent may give a sub-agent in one country. Saving this does not pay anyone and does not change a fee."
        />
      }
    >
      {allowed ? (
        <div className="ui-form ui-exchange">
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
          <label>
            Country
            <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
              <option value="">Choose</option>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Maximum percent of the sending pool
            <input value={percent} onChange={(event) => setPercent(event.target.value)} inputMode="decimal" placeholder="25" />
          </label>
          <Button pending={pending} disabled={pending} onClick={() => void save()}>
            {pending ? "Saving..." : "Save maximum"}
          </Button>
          {ceilings.length === 0 ? <p>No country maximum has been saved.</p> : null}
          {ceilings.length > 0 ? (
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Country</th>
                  <th>Maximum</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {ceilings.map((row) => (
                  <tr key={row.countryCode}>
                    <td>{row.countryName}</td>
                    <td>{row.percent}%</td>
                    <td>
                      <Button variant="secondary" disabled={pending} onClick={() => void remove(row)}>
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : (
        <p>A platform administrator or platform finance user sets this maximum.</p>
      )}
    </FormPage>
  );
}

function ceilingError(code: string): string {
  if (code === "forbidden") {
    return "A platform administrator or platform finance user sets this maximum.";
  }
  if (code === "not_ready") {
    return "Sub-agent commission limits are not ready because the server has not been updated yet.";
  }
  if (code === "not_found") {
    return "That country maximum is no longer saved.";
  }
  return "The maximum could not be saved. Use a percent from 0 to 100, with up to two decimal places, for a country that has been added.";
}
