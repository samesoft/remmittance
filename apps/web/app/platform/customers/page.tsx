"use client";

import { useEffect, useRef, useState } from "react";
import { apiDownload, apiRequest } from "../../lib/api";
import { useCountryCatalog } from "../../lib/country-catalog";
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
  middleName: string | null;
  familyName: string;
  country: string | null;
  mobile: string | null;
  documentUploaded: boolean;
};

type Draft = {
  id: string;
  reference: string;
  givenName: string;
  middleName: string;
  familyName: string;
  country: string;
};

type Page = {
  customers: CustomerRow[];
  nextCursor: string | null;
};

type CustomerDocument = {
  id: string;
  documentType: string;
  issuingCountry: string;
  issueDate: string | null;
  expiryDate: string | null;
  maskedNumber: string | null;
  scanStatus: string;
  reviewStatus: string;
  recordedLegalName: string | null;
  singleNameReview: boolean;
  previousDocumentId: string | null;
  createdAt: string;
};

const previewSummary: Summary = {
  total: 3,
  countries: [
    { country: "US", count: 2 },
    { country: "KE", count: 1 },
  ],
};

const previewCustomers: CustomerRow[] = [
  { id: "1", reference: "C-100", givenName: "Amina", middleName: null, familyName: "Hassan", country: "KE", mobile: "+254700000001", documentUploaded: true },
  { id: "2", reference: "C-101", givenName: "Sahra", middleName: null, familyName: "Wahelie", country: "US", mobile: "+16122297630", documentUploaded: false },
  { id: "3", reference: "C-102", givenName: "Faarah", middleName: null, familyName: "Jaama", country: "US", mobile: "+16125550100", documentUploaded: false },
];

const previewDocuments: Record<string, CustomerDocument[]> = {
  "1": [
    {
      id: "d-1",
      documentType: "PASSPORT",
      issuingCountry: "KE",
      issueDate: "2019-04-02",
      expiryDate: "2029-04-01",
      maskedNumber: "····4412",
      scanStatus: "CLEAN",
      reviewStatus: "APPROVED",
      recordedLegalName: "Amina Hassan",
      singleNameReview: false,
      previousDocumentId: null,
      createdAt: "2026-01-04T00:00:00.000Z",
    },
  ],
  "2": [],
  "3": [],
};

const documentTypeLabels: Record<string, string> = {
  PASSPORT: "Passport",
  NATIONAL_ID: "National ID",
  RESIDENCE_PERMIT: "Residence permit",
  OTHER: "Other",
};

const statusLabels: Record<string, string> = {
  CLEAN: "Clean",
  PENDING: "Pending",
  REJECTED: "Rejected",
  UNREVIEWED: "Unreviewed",
  APPROVED: "Approved",
};

export default function CustomerReportPage() {
  const session = useSession();
  const compliance = session.principal?.platformRoles.includes("PLATFORM_COMPLIANCE") === true;
  const platformAdmin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;
  const [summary, setSummary] = useState<Summary | null>(entryPreview ? previewSummary : null);
  const [page, setPage] = useState<Page | null>(entryPreview ? { customers: previewCustomers, nextCursor: null } : null);
  const [country, setCountry] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [catalog, setCatalog] = useState<CustomerRow[]>(entryPreview ? previewCustomers : []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<CustomerDocument[] | null>(null);
  const [documentsPending, setDocumentsPending] = useState(false);
  const documentRequest = useRef(0);
  const countries = useCountryCatalog(session.token);
  const names = new Map(countries.map((item) => [item.code, item.name]));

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
      const customers = catalog.filter((customer) => {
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

  function openDocuments(customer: CustomerRow): void {
    setError("");
    setNotice("");
    setDraft(null);
    const request = documentRequest.current + 1;
    documentRequest.current = request;
    if (viewingId === customer.id) {
      setViewingId(null);
      setDocuments(null);
      setDocumentsPending(false);
      return;
    }
    setViewingId(customer.id);
    setDocuments(null);
    if (entryPreview) {
      setDocuments(previewDocuments[customer.id] ?? []);
      setDocumentsPending(false);
      return;
    }
    if (!session.token) {
      return;
    }
    setDocumentsPending(true);
    void apiRequest<{ documents: CustomerDocument[] }>(
      `/platform/customer-report/${customer.id}/documents`,
      session.token,
    ).then((result) => {
      if (documentRequest.current !== request) {
        return;
      }
      setDocumentsPending(false);
      if (!result.ok) {
        setViewingId(null);
        setDocuments(null);
        setError("The documents could not be loaded.");
        return;
      }
      setDocuments(result.data.documents);
      setError("");
    });
  }

  function openEdit(customer: CustomerRow): void {
    documentRequest.current += 1;
    setError("");
    setNotice("");
    setViewingId(null);
    setDocuments(null);
    setDocumentsPending(false);
    setDraft({
      id: customer.id,
      reference: customer.reference,
      givenName: customer.givenName,
      middleName: customer.middleName ?? "",
      familyName: customer.familyName,
      country: customer.country ?? "",
    });
  }

  async function saveEdit(event: { preventDefault: () => void }): Promise<void> {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const givenName = draft.givenName.trim();
    const familyName = draft.familyName.trim();
    const residenceCountry = draft.country.trim().toUpperCase();
    if (!givenName || !familyName) {
      setError("Given name and family name are required.");
      return;
    }
    if (!countries.some((item) => item.code === residenceCountry)) {
      setError("Choose a country from the country list.");
      return;
    }
    const body = {
      givenName,
      middleName: draft.middleName.trim() || null,
      familyName,
      residenceCountry,
    };
    if (entryPreview) {
      const next = catalog.map((customer) => customer.id === draft.id
        ? { ...customer, givenName, middleName: body.middleName, familyName, country: residenceCountry }
        : customer);
      setCatalog(next);
      setSummary({
        total: next.length,
        countries: [...next.reduce((counts, customer) => {
          const key = customer.country ?? "";
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return counts;
        }, new Map<string, number>()).entries()]
          .map(([code, count]) => ({ country: code || null, count }))
          .sort((left, right) => right.count - left.count),
      });
      const needle = name.trim().toLowerCase();
      const digits = mobile.replace(/\D/g, "");
      setPage({
        customers: next.filter((customer) => {
          if (country && customer.country !== country) {
            return false;
          }
          if (needle && !`${customer.givenName} ${customer.familyName}`.toLowerCase().includes(needle)) {
            return false;
          }
          if (digits && !(customer.mobile ?? "").includes(digits)) {
            return false;
          }
          return true;
        }),
        nextCursor: null,
      });
      setDraft(null);
      setError("");
      setNotice("Customer saved.");
      return;
    }
    setPending(true);
    const result = await apiRequest<CustomerRow>(`/platform/customer-report/${draft.id}`, session.token, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.field === "residenceCountry"
        ? "Choose a country from the country list."
        : result.field === "givenName" || result.field === "familyName" || result.field === "middleName"
          ? "Enter the name as it should appear on the profile."
          : "The customer could not be saved.");
      return;
    }
    setDraft(null);
    setError("");
    setNotice("Customer saved.");
    loadSummary();
    loadPage({ country, name, mobile, cursor });
  }

  async function openFile(documentId: string): Promise<void> {
    const file = await apiDownload(`/customers/${viewingId}/documents/${documentId}/file`, session.token);
    if (!file.ok) {
      setError("The file stays closed until the scan is clean.");
      return;
    }
    const url = URL.createObjectURL(file.blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = file.fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function decide(documentId: string, decision: "APPROVED" | "REJECTED"): Promise<void> {
    if (!viewingId) {
      return;
    }
    setPending(true);
    const result = await apiRequest(`/customers/${viewingId}/documents/${documentId}/review`, session.token, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    setPending(false);
    if (!result.ok) {
      setError("The document can be reviewed after the scan is clean.");
      return;
    }
    setNotice(decision === "APPROVED" ? "Document approved." : "Document rejected.");
    setError("");
    const refreshed = await apiRequest<{ documents: CustomerDocument[] }>(
      `/platform/customer-report/${viewingId}/documents`,
      session.token,
    );
    if (refreshed.ok) {
      setDocuments(refreshed.data.documents);
    }
  }

  function chooseCountry(code: string): void {
    setCountry(code);
    setCursor("");
    loadPage({ country: code, name, mobile, cursor: "" });
  }

  const rows = page?.customers ?? [];
  const viewing = rows.find((customer) => customer.id === viewingId) ?? catalog.find((customer) => customer.id === viewingId) ?? null;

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
          <Button type="submit" pending={pending} disabled={pending}>{pending ? "Searching..." : "Search"}</Button>
        </form>
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {draft ? (
        <form className="ui-form customer-edit" onSubmit={(event) => void saveEdit(event)}>
          <p className="customer-edit-title">Edit {draft.reference}</p>
          <label>
            Given name
            <input value={draft.givenName} onChange={(event) => setDraft({ ...draft, givenName: event.target.value })} required />
          </label>
          <label>
            Middle name
            <input value={draft.middleName} onChange={(event) => setDraft({ ...draft, middleName: event.target.value })} />
          </label>
          <label>
            Family name
            <input value={draft.familyName} onChange={(event) => setDraft({ ...draft, familyName: event.target.value })} required />
          </label>
          <label>
            Country
            <select
              value={countries.some((item) => item.code === draft.country) ? draft.country : ""}
              onChange={(event) => setDraft({ ...draft, country: event.target.value })}
              required
            >
              <option value="">Choose</option>
              {countries.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          <div className="customer-edit-actions">
            <Button type="submit" pending={pending} disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
            <Button type="button" variant="secondary" onClick={() => setDraft(null)}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {viewing ? (
        <section className="customer-documents" aria-label={`Documents for ${viewing.reference}`}>
          <p className="customer-edit-title">
            Documents for {[viewing.givenName, viewing.middleName, viewing.familyName].filter(Boolean).join(" ")} · {viewing.reference}
          </p>
          <p className="hint">
            {compliance
              ? "Open file is available after the scan is clean. A pending upload stays closed."
              : "This record does not open the file."}
          </p>
          {documentsPending ? <p>Loading documents...</p> : null}
          {documents && documents.length === 0 ? <p>No documents are on file.</p> : null}
          {documents && documents.length > 0 ? (
            <DataTable
              caption={`Documents for ${viewing.reference}`}
              columns={[
                { key: "type", header: "Type" },
                { key: "country", header: "Issued in" },
                { key: "number", header: "Number" },
                { key: "issued", header: "Issued" },
                { key: "expiry", header: "Expiry" },
                { key: "name", header: "Name on document" },
                { key: "scan", header: "Scan" },
                { key: "review", header: "Review" },
                { key: "note", header: "Note" },
                ...(compliance ? [{ key: "action", header: "Review" }] : []),
              ]}
              rows={documents.map((document) => ({
                id: document.id,
                cells: {
                  type: documentTypeLabels[document.documentType] ?? document.documentType,
                  country: names.get(document.issuingCountry) ?? document.issuingCountry,
                  number: document.maskedNumber ?? "—",
                  issued: document.issueDate ?? "—",
                  expiry: document.expiryDate ?? "—",
                  name: document.recordedLegalName ?? "—",
                  scan: statusLabels[document.scanStatus] ?? document.scanStatus,
                  review: statusLabels[document.reviewStatus] ?? document.reviewStatus,
                  note: [
                    document.previousDocumentId ? "Replacement" : "",
                    document.singleNameReview ? "Single-name review" : "",
                  ].filter(Boolean).join(" · ") || "—",
                  ...(compliance ? {
                    action: (
                      <span className="ui-row-actions">
                        <Button variant="quiet" disabled={pending} onClick={() => void openFile(document.id)}>Open file</Button>
                        <Button variant="quiet" disabled={pending} onClick={() => void decide(document.id, "APPROVED")}>Approve</Button>
                        <Button variant="quiet" disabled={pending} onClick={() => void decide(document.id, "REJECTED")}>Reject</Button>
                      </span>
                    ),
                  } : {}),
                },
              }))}
            />
          ) : null}
          <div className="customer-edit-actions">
            <Button type="button" variant="secondary" onClick={() => {
              documentRequest.current += 1;
              setViewingId(null);
              setDocuments(null);
              setDocumentsPending(false);
            }}
            >
              Close
            </Button>
          </div>
        </section>
      ) : null}
      <p>Customers: <strong>{summary ? summary.total.toLocaleString() : "…"}</strong></p>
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
            { key: "reference", header: "Reference" },
            { key: "uploaded", header: "Document" },
            { key: "document", header: "View Doc" },
            ...(platformAdmin ? [{ key: "edit", header: "Edit" }] : []),
          ]}
          rows={rows.map((customer) => ({
            id: customer.id,
            selected: draft?.id === customer.id || viewingId === customer.id,
            cells: {
              name: [customer.givenName, customer.middleName, customer.familyName].filter(Boolean).join(" "),
              mobile: customer.mobile ?? "—",
              country: customer.country ? names.get(customer.country) ?? customer.country : "—",
              reference: customer.reference,
              uploaded: customer.documentUploaded ? "Yes" : "No",
              document: (
                <Button
                  variant="quiet"
                  pending={documentsPending && viewingId === customer.id}
                  onClick={() => openDocuments(customer)}
                >
                  {documentsPending && viewingId === customer.id ? "Loading..." : "View Doc"}
                </Button>
              ),
              ...(platformAdmin ? { edit: <Button variant="quiet" onClick={() => openEdit(customer)}>Edit</Button> } : {}),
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
