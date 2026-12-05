"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { countryOptions } from "../../lib/countries";
import { useSession } from "../../lib/session";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";

type Summary = {
  total: number;
  countries: Array<{ country: string | null; count: number }>;
};

type CustomerRow = {
  id: string;
  reference: string;
  givenName: string;
  familyName: string;
  country: string | null;
  mobile: string | null;
  agentName: string;
};

type Page = {
  customers: CustomerRow[];
  nextCursor: string | null;
};

const previewSummary: Summary = {
  total: 3,
  countries: [
    { country: "US", count: 2 },
    { country: "KE", count: 1 },
  ],
};

const previewCustomers: CustomerRow[] = [
  { id: "1", reference: "C-100", givenName: "Amina", familyName: "Hassan", country: "KE", mobile: "+254700000001", agentName: "Harbor Exchange" },
  { id: "2", reference: "C-101", givenName: "Sahra", familyName: "Wahelie", country: "US", mobile: "+16122297630", agentName: "Karamel Mall" },
  { id: "3", reference: "C-102", givenName: "Faarah", familyName: "Jaama", country: "US", mobile: "+16125550100", agentName: "Karamel Mall" },
];

export default function CustomerReportPage() {
  const session = useSession();
  const [summary, setSummary] = useState<Summary | null>(entryPreview ? previewSummary : null);
  const [page, setPage] = useState<Page | null>(entryPreview ? { customers: previewCustomers, nextCursor: null } : null);
  const [country, setCountry] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const names = new Map(countryOptions().map((item) => [item.code, item.name]));

  function loadSummary(): void {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<Summary>("/platform/customer-report/summary", session.token).then((result) => {
      if (!result.ok) {
        setError("The customer counts could not be loaded.");
        return;
      }
      setSummary(result.data);
    });
  }

  function loadPage(next: { country: string; name: string; mobile: string; cursor: string }): void {
    if (entryPreview) {
      const needle = next.name.trim().toLowerCase();
      const digits = next.mobile.replace(/\D/g, "");
      const customers = previewCustomers.filter((customer) => {
        if (next.country && customer.country !== next.country) {
          return false;
        }
        if (needle && !`${customer.givenName} ${customer.familyName}`.toLowerCase().includes(needle)) {
          return false;
        }
        if (digits && !(customer.mobile ?? "").includes(digits)) {
          return false;
        }
        return true;
      });
      setPage({ customers, nextCursor: null });
      setError("");
      return;
    }
    if (!session.token) {
      return;
    }
    const params = new URLSearchParams();
    if (next.country) {
      params.set("country", next.country);
    }
    if (next.name.trim()) {
      params.set("name", next.name.trim());
    }
    if (next.mobile.trim()) {
      params.set("mobile", next.mobile.trim());
    }
    if (next.cursor) {
      params.set("cursor", next.cursor);
    }
    setPending(true);
    void apiRequest<Page>(`/platform/customer-report?${params.toString()}`, session.token).then((result) => {
      setPending(false);
      if (!result.ok) {
        setError(result.field === "name"
          ? "Enter at least two letters of the first or last name."
          : result.field === "mobile"
            ? "Enter at least four digits of the mobile number."
            : "The customer list could not be loaded.");
        return;
      }
      setPage(result.data);
      setError("");
    });
  }

  useEffect(() => {
    loadSummary();
    loadPage({ country: "", name: "", mobile: "", cursor: "" });
  }, [session.token]);

  function search(nextCursor = ""): void {
    setCursor(nextCursor);
    loadPage({ country, name, mobile, cursor: nextCursor });
  }

  function chooseCountry(code: string): void {
    setCountry(code);
    setCursor("");
    loadPage({ country: code, name, mobile, cursor: "" });
  }

  const rows = page?.customers ?? [];

  return (
    <ListPage
      className="ui-list-compact customer-report"
      header={
        <PageHeader
          title="Customer report"
          description="50 customers at a time. Search the start of a name or mobile number."
        />
      }
      filters={
        <form
          className="ui-form customer-report-filters"
          onSubmit={(event) => {
            event.preventDefault();
            search("");
          }}
        >
          <label>
            Country
            <select value={country} onChange={(event) => chooseCountry(event.target.value)}>
              <option value="">All countries</option>
              {(summary?.countries ?? []).flatMap((item) => item.country ? [(
                <option key={item.country} value={item.country}>
                  {names.get(item.country) ?? item.country} ({item.count.toLocaleString()})
                </option>
              )] : [])}
            </select>
          </label>
          <label>
            Name
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Hassan or Amina Hassan" />
          </label>
          <label>
            Mobile
            <input value={mobile} onChange={(event) => setMobile(event.target.value)} placeholder="16122297630" />
          </label>
          <Button type="submit" disabled={pending}>{pending ? "Searching..." : "Search"}</Button>
        </form>
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <p>Customers: <strong>{summary ? summary.total.toLocaleString() : "…"}</strong></p>
      {summary && summary.countries.length > 0 ? (
        <ul className="customer-report-counts">
          {summary.countries.map((item) => {
            const selected = (item.country ?? "") === country;
            const label = item.country ? names.get(item.country) ?? item.country : "No country";
            return (
              <li key={item.country ?? "none"}>
                <button
                  type="button"
                  className={selected ? "is-selected" : undefined}
                  onClick={() => chooseCountry(selected ? "" : item.country ?? "")}
                >
                  {label} {item.count.toLocaleString()}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title="No customers match" description="Try another name, mobile number, or country." />
      ) : (
        <DataTable
          className="ui-users-table"
          caption="Customers"
          columns={[
            { key: "name", header: "Name" },
            { key: "mobile", header: "Mobile" },
            { key: "country", header: "Country" },
            { key: "agent", header: "Main agent" },
            { key: "reference", header: "Reference" },
          ]}
          rows={rows.map((customer) => ({
            id: customer.id,
            cells: {
              name: `${customer.givenName} ${customer.familyName}`,
              mobile: customer.mobile ?? "—",
              country: customer.country ? names.get(customer.country) ?? customer.country : "—",
              agent: customer.agentName,
              reference: customer.reference,
            },
          }))}
        />
      )}
      {page?.nextCursor ? (
        <Button disabled={pending} onClick={() => search(page.nextCursor ?? "")}>Next 50</Button>
      ) : null}
    </ListPage>
  );
}
