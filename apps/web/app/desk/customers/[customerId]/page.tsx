"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiDownload, apiRequest, formatMinor } from "../../../lib/api";
import { useSession } from "../../../lib/session";

type Profile = {
  id: string;
  customerReference: string;
  givenName: string;
  familyName: string;
  activeContact: string | null;
};

type History = {
  count: number;
  totalSourceAmountMinor: number;
  transfers: Array<{
    id: string;
    transferReference: string;
    sourceAmountMinor: number;
    currencyCode: string;
    status: string;
    customerRole: string;
  }>;
};

type DocumentRow = {
  id: string;
  documentType: string;
  issuingCountry: string;
  maskedNumber: string | null;
  scanStatus: string;
  reviewStatus: string;
  previousDocumentId: string | null;
  contentType?: string;
  byteSize?: number;
};

export default function CustomerPage() {
  const params = useParams<{ customerId: string }>();
  const customerId = params.customerId;
  const session = useSession();
  const reviewer = session.principal?.memberships.some((membership) => membership.role === "DOCUMENT_REVIEWER") === true;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [query, setQuery] = useState("");
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load(search = query) {
    if (!session.token) {
      return;
    }
    const [profileResult, historyResult, documentResult] = await Promise.all([
      apiRequest<Profile>(`/customers/${customerId}`, session.token),
      apiRequest<History>(
        `/customers/${customerId}/transfers${search ? `?q=${encodeURIComponent(search)}` : ""}`,
        session.token,
      ),
      apiRequest<DocumentRow[]>(`/customers/${customerId}/documents`, session.token),
    ]);
    if (!profileResult.ok) {
      setError(profileResult.error);
      setProfile(null);
    } else {
      setProfile(profileResult.data);
      setError("");
    }
    if (historyResult.ok) {
      setHistory(historyResult.data);
    }
    if (documentResult.ok) {
      setDocuments(documentResult.data);
    }
  }

  useEffect(() => {
    void load("");
  }, [session.token, customerId]);

  async function addPhone(event: FormEvent) {
    event.preventDefault();
    const result = await apiRequest(`/customers/${customerId}/mobile-numbers`, session.token, {
      method: "POST",
      body: JSON.stringify({ e164: phone, asActive: true }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPhone("");
    setNotice("Active contact updated.");
    await load();
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("invalid_request");
      return;
    }
    const contentType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `/customers/${customerId}/documents`,
      session.token,
      {
        method: "POST",
        body: JSON.stringify({
          documentType: String(form.get("documentType")),
          issuingCountry: String(form.get("issuingCountry")),
          fileName: file.name,
          contentType,
          byteSize: file.size,
          documentNumber: String(form.get("documentNumber") || "") || undefined,
        }),
      },
    );
    if (!opened.ok) {
      setError(opened.error);
      return;
    }
    const uploaded = await apiRequest<{ scanStatus: string }>("/document-uploads", session.token, {
      method: "PUT",
      headers: { "content-type": contentType, "upload-token": opened.data.uploadToken },
      body: await file.arrayBuffer(),
    });
    event.currentTarget.reset();
    if (!uploaded.ok) {
      setError(uploaded.error);
      return;
    }
    setNotice(`Upload stored with scan ${uploaded.data.scanStatus}.`);
    await load();
  }

  async function review(documentId: string, decision: "APPROVED" | "REJECTED") {
    const result = await apiRequest(`/customers/${customerId}/documents/${documentId}/review`, session.token, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  async function openFile(documentId: string) {
    const file = await apiDownload(`/customers/${customerId}/documents/${documentId}/file`, session.token);
    if (!file.ok) {
      setError(file.error);
      return;
    }
    const url = URL.createObjectURL(file.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section>
      <h1>{profile ? `${profile.givenName} ${profile.familyName}` : "Customer"}</h1>
      {profile ? (
        <p>
          {profile.customerReference}
          {profile.activeContact ? ` · ${profile.activeContact}` : ""}
        </p>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void load(query);
        }}
      >
        <label>
          Search your transfers for this person
          <input value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button type="submit">Search</button>
      </form>
      {history ? (
        <>
          <p>
            {history.count} transfer{history.count === 1 ? "" : "s"} ·{" "}
            {formatMinor(history.totalSourceAmountMinor)}
          </p>
          <ul className="plain">
            {history.transfers.map((transfer) => (
              <li key={transfer.id}>
                <Link href={`/desk/transfers/${transfer.id}`}>{transfer.transferReference}</Link>
                {" · "}
                {formatMinor(transfer.sourceAmountMinor, transfer.currencyCode)} · {transfer.status} ·{" "}
                {transfer.customerRole}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <form onSubmit={addPhone}>
        <h2>Active mobile number</h2>
        <label>
          Number
          <input value={phone} onChange={(event) => setPhone(event.target.value)} required />
        </label>
        <button type="submit">Make this the active contact</button>
      </form>

      <form onSubmit={upload}>
        <h2>Document</h2>
        <p className="hint">A profile does not open the file. Upload keeps the number off this page after you send it.</p>
        <label>
          Type
          <select name="documentType" defaultValue="PASSPORT">
            <option value="PASSPORT">Passport</option>
            <option value="NATIONAL_ID">National ID</option>
            <option value="RESIDENCE_PERMIT">Residence permit</option>
            <option value="OTHER">Other</option>
          </select>
        </label>
        <label>
          Issuing country
          <input name="issuingCountry" maxLength={2} required />
        </label>
        <label>
          Document number
          <input name="documentNumber" autoComplete="off" />
        </label>
        <label>
          File
          <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required />
        </label>
        <button type="submit">Upload</button>
      </form>
      <ul className="plain">
        {documents.map((document) => (
          <li key={document.id}>
            {document.documentType} · {document.issuingCountry} · {document.maskedNumber ?? "no number"} ·{" "}
            {document.scanStatus} · {document.reviewStatus}
            {document.previousDocumentId ? " · replacement" : ""}
            {reviewer ? (
              <span>
                {" "}
                <button type="button" onClick={() => void openFile(document.id)}>
                  Open file
                </button>
                <button type="button" onClick={() => void review(document.id, "APPROVED")}>
                  Approve
                </button>
                <button type="button" onClick={() => void review(document.id, "REJECTED")}>
                  Reject
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
