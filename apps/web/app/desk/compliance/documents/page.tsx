"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiDownload, apiRequest } from "../../../lib/api";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { entryPreview } from "../../../ui/preview-principals";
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
  isActive: boolean;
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
  const canUpdate = compliance || entryPreview;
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
  const [updateOpen, setUpdateOpen] = useState(false);
  const [documentType, setDocumentType] = useState("PASSPORT");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef(0);

  function personName(customer: CustomerRow): string {
    return [customer.givenName, customer.middleName, customer.familyName].filter(Boolean).join(" ");
  }

  async function loadCustomers(nextMode: "lookup" | "missing", cursor = ""): Promise<void> {
    if (entryPreview) {
      setPending(false);
      setError("");
      setPage(nextMode === "missing"
        ? { customers: [], nextCursor: null }
        : {
            customers: [{
              id: "11111111-1111-4111-8111-111111111111",
              reference: "CUS-PREVIEW",
              givenName: "Amina",
              middleName: null,
              familyName: "Hassan",
              country: "KE",
              mobile: "+254700000000",
              documentUploaded: true,
            }],
            nextCursor: null,
          });
      return;
    }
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
    setUpdateOpen(false);
    setDocumentsPending(true);
    if (entryPreview) {
      setDocuments([{
        id: "22222222-2222-4222-8222-222222222222",
        documentType: "PASSPORT",
        issuingCountry: "KE",
        issueDate: "2020-01-02",
        expiryDate: "2030-01-02",
        maskedNumber: "····5678",
        scanStatus: "CLEAN",
        reviewStatus: "UNREVIEWED",
        recordedLegalName: personName(customer),
        isActive: true,
      }]);
      setDocumentsPending(false);
      return;
    }
    const result = await apiRequest<{ documents: CustomerDocument[] }>(
      `/platform/customer-report/${customer.id}/documents`,
      session.token,
    );
    setDocumentsPending(false);
    if (!result.ok) {
      setDocuments(null);
      setError(result.status === 403
        ? "This sign-in cannot list document records."
        : "The documents could not be loaded.");
      return;
    }
    setDocuments(result.data.documents);
    setError("");
  }

  async function saveDocument(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = event.currentTarget;
    if (!selected) {
      return;
    }
    const country = issuingCountry.trim().toUpperCase();
    const number = documentNumber.trim();
    const expiry = expiryDate.trim();
    const chosen = form.elements.namedItem("file");
    const file = chosen instanceof HTMLInputElement ? chosen.files?.[0] ?? null : null;
    if (!/^[A-Z]{2}$/.test(country)) {
      setError("Enter the two-letter issuing country.");
      setNotice("");
      return;
    }
    if (documentType === "PASSPORT" && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
      setError("Enter the passport expiry date.");
      setNotice("");
      return;
    }
    if (number && !/^[A-Za-z0-9]{4,32}$/.test(number)) {
      setError("The document number uses 4 to 32 letters or digits.");
      setNotice("");
      return;
    }
    if (!file || file.size === 0) {
      setError("Choose a PDF, JPEG, or PNG file.");
      setNotice("");
      return;
    }
    const contentType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    if (!["application/pdf", "image/jpeg", "image/png"].includes(contentType)) {
      setError("Choose a PDF, JPEG, or PNG file.");
      setNotice("");
      return;
    }
    if (file.size > 10_485_760) {
      setError("The file must be 10 MB or smaller.");
      setNotice("");
      return;
    }
    if (entryPreview) {
      setError("");
      setNotice("Preview does not store a document.");
      return;
    }
    if (!session.token) {
      return;
    }
    const active = documents?.find((item) => item.isActive) ?? null;
    setSaving(true);
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      active
        ? `/customers/${selected.id}/documents/${active.id}/replacement`
        : `/customers/${selected.id}/documents`,
      session.token,
      {
        method: "POST",
        body: JSON.stringify({
          documentType,
          issuingCountry: country,
          expiryDate: expiry || undefined,
          fileName: file.name,
          contentType,
          byteSize: file.size,
          documentNumber: number || undefined,
        }),
      },
    );
    if (!opened.ok) {
      setSaving(false);
      setNotice("");
      setError(opened.status === 403
        ? "This update is for platform compliance."
        : opened.error === "invalid_request"
          ? "Check the document type, country, expiry, and file."
          : "The document could not be updated.");
      return;
    }
    const uploaded = await apiRequest<{ scanStatus: string }>("/document-uploads", session.token, {
      method: "PUT",
      headers: { "content-type": contentType, "upload-token": opened.data.uploadToken },
      body: await file.arrayBuffer(),
    });
    setSaving(false);
    if (!uploaded.ok) {
      setNotice("");
      setError(uploaded.error === "invalid_request"
        ? "The file did not match the declared type or size."
        : "The file was not stored. The active document is unchanged.");
      return;
    }
    form.reset();
    setDocumentNumber("");
    setExpiryDate("");
    setUpdateOpen(false);
    setError("");
    if (uploaded.data.scanStatus === "CLEAN") {
      setNotice("This document is now the active one. The earlier file stays.");
      setPage((current) => current ? {
        ...current,
        customers: current.customers.map((customer) => customer.id === selected.id
          ? { ...customer, documentUploaded: true }
          : customer),
      } : current);
    } else if (uploaded.data.scanStatus === "REJECTED") {
      setNotice("The scan was rejected. The active document is unchanged.");
    } else {
      setNotice("The file is waiting for a scan. The active document is unchanged.");
    }
    await openDocuments(selected);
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
          description="Find a customer's active document, or list customers who have none. A profile does not open the file. An update keeps the earlier file and makes the clean replacement the one active document."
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
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {mode === "missing" && pending && !page ? <LoadingState label="Loading customers with no document." /> : null}
      {mode === "lookup" && !page && !error ? (
        <EmptyState title="Look up a document" description="Enter a name or a mobile number. The result lists that customer's documents." />
      ) : null}
      {page && rows.length === 0 ? (
        <EmptyState
          title={mode === "missing" ? "No customers without a document" : "No customers match"}
          description={mode === "missing" ? "Every listed customer has an active document." : "Try another name or mobile number."}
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
              document: customer.documentUploaded ? "Active" : "None",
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
              ? "One document is active. Open file is available after the scan is clean. A pending upload stays closed."
              : "This record does not open the file. One document is active."}
          </p>
          {canUpdate ? (
            <Button variant="secondary" onClick={() => { setUpdateOpen((open) => !open); setError(""); }}>
              {updateOpen ? "Close update" : documents?.some((item) => item.isActive) ? "Update document" : "Add document"}
            </Button>
          ) : null}
          {canUpdate && updateOpen ? (
            <form className="ui-form" onSubmit={(event) => void saveDocument(event)}>
              <label>
                Type
                <select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
                  <option value="PASSPORT">Passport</option>
                  <option value="NATIONAL_ID">National ID</option>
                  <option value="RESIDENCE_PERMIT">Residence permit</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label>
                Issuing country
                <select value={issuingCountry} onChange={(event) => setIssuingCountry(event.target.value)} required>
                  <option value="">Select a country</option>
                  {countries.map((country) => (
                    <option key={country.code} value={country.code}>{country.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Document number
                <input value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value)} autoComplete="off" />
              </label>
              <label>
                Expiry date
                <input value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} type="date" required={documentType === "PASSPORT"} />
              </label>
              <label>
                File
                <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
              </label>
              <Button type="submit" pending={saving}>{saving ? "Saving..." : "Save document"}</Button>
            </form>
          ) : null}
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
                { key: "active", header: "Active" },
                ...(compliance ? [{ key: "action", header: "File" }] : []),
              ]}
              rows={[...documents].sort((left, right) => Number(right.isActive) - Number(left.isActive)).map((document) => ({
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
                  active: document.isActive ? "Active" : "Earlier",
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
