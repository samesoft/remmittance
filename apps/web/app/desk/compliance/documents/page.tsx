"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiDownload, apiRequest } from "../../../lib/api";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";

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

export default function DocumentLookupPage() {
  const session = useSession();
  const compliance = session.principal?.platformRoles.includes("PLATFORM_COMPLIANCE") === true;
  const countries = useCountryCatalog(session.token);
  const names = new Map(countries.map((item) => [item.code, item.name]));
  const [mode, setMode] = useState<"lookup" | "missing">("lookup");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [documents, setDocuments] = useState<CustomerDocument[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [documentsPending, setDocumentsPending] = useState(false);
  const request = useRef(0);

  function personName(customer: CustomerRow): string {
    return [customer.givenName, customer.middleName, customer.familyName].filter(Boolean).join(" ");
  }

  async function loadCustomers(nextMode: "lookup" | "missing", cursor = ""): Promise<void> {
    if (!session.token) {
      return;
    }
    const params = new URLSearchParams();
    if (nextMode === "missing") {
      params.set("missing", "1");
    } else {
      if (name.trim()) {
        params.set("name", name.trim());
      }
      if (mobile.trim()) {
        params.set("mobile", mobile.trim());
      }
    }
    if (cursor) {
      params.set("cursor", cursor);
    }
    const mine = ++request.current;
    setPending(true);
    const result = await apiRequest<Page>(`/platform/customer-report?${params.toString()}`, session.token);
    if (mine !== request.current) {
      return;
    }
    setPending(false);
    if (!result.ok) {
      setPage(null);
      setError(result.status === 403
        ? "This lookup is for platform compliance."
        : result.field === "name"
          ? "Enter at least two letters of the first or last name."
          : result.field === "mobile"
            ? "Enter at least four digits of the mobile number."
            : "The customer list could not be loaded.");
      return;
    }
    setPage(result.data);
    setError("");
  }

  useEffect(() => {
    if (mode !== "missing" || !session.token) {
      return;
    }
    void loadCustomers("missing");
  }, [mode, session.token]);

  function showLookup(event: FormEvent): void {
    event.preventDefault();
    setSelectedId("");
    setDocuments(null);
    if (!name.trim() && !mobile.trim()) {
      setPage(null);
      setError("Enter a name or a mobile number.");
      return;
    }
    void loadCustomers("lookup");
  }

  function chooseMode(next: "lookup" | "missing"): void {
    request.current += 1;
    setPending(false);
    setMode(next);
    setPage(null);
    setSelectedId("");
    setDocuments(null);
    setError("");
  }

  async function openDocuments(customer: CustomerRow): Promise<void> {
    if (!session.token) {
      return;
    }
    setSelectedId(customer.id);
    setDocuments(null);
    setDocumentsPending(true);
    const result = await apiRequest<{ documents: CustomerDocument[] }>(
      `/platform/customer-report/${customer.id}/documents`,
      session.token,
    );
    setDocumentsPending(false);
    if (!result.ok) {
      setDocuments(null);
      setError("The documents could not be loaded.");
      return;
    }
    setDocuments(result.data.documents);
    setError("");
  }

  async function openFile(documentId: string): Promise<void> {
    if (!selectedId) {
      return;
    }
    const file = await apiDownload(`/customers/${selectedId}/documents/${documentId}/file`, session.token);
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

  const selected = page?.customers.find((customer) => customer.id === selectedId) ?? null;
  const rows = page?.customers ?? [];

  return (
    <ListPage
      header={
        <PageHeader
          title="Document lookup"
          description="Find a customer's documents, or list customers who have no document on file. A profile does not open the file."
          action={<a href="/desk/compliance">Pending transfers</a>}
        />
      }
    >
      <div className="choice-row">
        <button type="button" aria-pressed={mode === "lookup"} onClick={() => chooseMode("lookup")}>Document lookup</button>
        <button type="button" className="secondary" aria-pressed={mode === "missing"} onClick={() => chooseMode("missing")}>No document</button>
      </div>
      {mode === "lookup" ? (
        <form className="ui-form customer-report-filters" onSubmit={showLookup}>
          <label>
            Name
            <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
          </label>
          <label>
            Mobile
            <input value={mobile} onChange={(event) => setMobile(event.target.value)} inputMode="tel" autoComplete="off" />
          </label>
          <Button type="submit" pending={pending} disabled={pending}>{pending ? "Searching..." : "Look up"}</Button>
        </form>
      ) : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {mode === "missing" && pending && !page ? <LoadingState label="Loading customers with no document." /> : null}
      {mode === "lookup" && !page && !error ? (
        <EmptyState title="Look up a document" description="Enter a name or a mobile number. The result lists that customer's documents." />
      ) : null}
      {page && rows.length === 0 ? (
        <EmptyState
          title={mode === "missing" ? "No customers without a document" : "No customers match"}
          description={mode === "missing" ? "Every listed customer has a document on file." : "Try another name or mobile number."}
        />
      ) : null}
      {rows.length > 0 ? (
        <DataTable
          caption={mode === "missing" ? "Customers with no document" : "Matching customers"}
          columns={[
            { key: "name", header: "Name" },
            { key: "mobile", header: "Mobile" },
            { key: "country", header: "Country" },
            { key: "reference", header: "Reference" },
            { key: "document", header: "Document" },
            ...(mode === "lookup" ? [{ key: "open", header: "Lookup" }] : []),
          ]}
          rows={rows.map((customer) => ({
            id: customer.id,
            selected: customer.id === selectedId,
            cells: {
              name: personName(customer),
              mobile: customer.mobile ?? "—",
              country: customer.country ? names.get(customer.country) ?? customer.country : "—",
              reference: customer.reference,
              document: customer.documentUploaded ? "On file" : "None",
              ...(mode === "lookup" ? {
                open: (
                  <Button
                    variant="quiet"
                    pending={documentsPending && selectedId === customer.id}
                    onClick={() => void openDocuments(customer)}
                  >
                    {documentsPending && selectedId === customer.id ? "Loading..." : "Documents"}
                  </Button>
                ),
              } : {}),
            },
          }))}
        />
      ) : null}
      {page?.nextCursor ? (
        <Button disabled={pending} onClick={() => void loadCustomers(mode, page.nextCursor ?? "")}>Next 50</Button>
      ) : null}
      {selected && mode === "lookup" ? (
        <section className="customer-documents" aria-label={`Documents for ${selected.reference}`}>
          <p className="customer-edit-title">Documents for {personName(selected)} · {selected.reference}</p>
          <p className="hint">
            {compliance
              ? "Open file is available after the scan is clean. A pending upload stays closed."
              : "This record does not open the file."}
          </p>
          {documentsPending ? <LoadingState label="Loading documents." /> : null}
          {documents && documents.length === 0 ? <p>No documents are on file.</p> : null}
          {documents && documents.length > 0 ? (
            <DataTable
              caption={`Documents for ${selected.reference}`}
              columns={[
                { key: "type", header: "Type" },
                { key: "country", header: "Issued in" },
                { key: "number", header: "Number" },
                { key: "issued", header: "Issued" },
                { key: "expiry", header: "Expiry" },
                { key: "name", header: "Name on document" },
                { key: "scan", header: "Scan" },
                { key: "review", header: "Review" },
                ...(compliance ? [{ key: "action", header: "File" }] : []),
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
                  ...(compliance ? {
                    action: <Button variant="quiet" onClick={() => void openFile(document.id)}>Open file</Button>,
                  } : {}),
                },
              }))}
            />
          ) : null}
        </section>
      ) : null}
    </ListPage>
  );
}
