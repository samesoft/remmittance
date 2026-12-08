"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiDownload, apiRequest, formatMinor } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { saveControl } from "../../../ui/save-lock";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";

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
    notice?: string;
    customerRole: string;
  }>;
};

type LimitSide = { regional: number | null; individual: number | null; effective: number | null; regionalMode: string };
type Limits = {
  notice: string;
  thresholdMeaning: string;
  single: LimitSide;
  monthly: LimitSide;
  drafts: Array<{ id: string; createdById: string; monthlyAmountMinor: number | null; reason: string }>;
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
  const [documentType, setDocumentType] = useState("PASSPORT");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const saveLock = useSaveLock();
  const [notice, setNotice] = useState("");
  const [limits, setLimits] = useState<Limits | null>(null);
  const [limitReason, setLimitReason] = useState("");
  const [limitMonthly, setLimitMonthly] = useState("");
  const [limitEffective, setLimitEffective] = useState("");
  const compliance = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  async function load(search = query) {
    if (!session.token) {
      return;
    }
    const [profileResult, historyResult, documentResult, limitResult] = await Promise.all([
      apiRequest<Profile>(`/customers/${customerId}`, session.token),
      apiRequest<History>(
        `/customers/${customerId}/transfers${search ? `?q=${encodeURIComponent(search)}` : ""}`,
        session.token,
      ),
      apiRequest<DocumentRow[]>(`/customers/${customerId}/documents`, session.token),
      apiRequest<Limits>(`/customers/${customerId}/sending-limits`, session.token),
    ]);
    setLoaded(true);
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
    setLimits(limitResult.ok ? limitResult.data : null);
  }

  useEffect(() => {
    void load("");
  }, [session.token, customerId]);

  async function proposeLimit(): Promise<void> {
    await saveLock.run(async () => {
    const result = await apiRequest(`/customers/${customerId}/sending-limits`, session.token, {
      method: "POST",
      body: JSON.stringify({
        singleMode: "NONE",
        singleAmountMinor: null,
        monthlyMode: limitMonthly.trim() ? "SET_AMOUNT" : "NONE",
        monthlyAmountMinor: limitMonthly.trim() ? Number(limitMonthly) : null,
        reason: limitReason,
        effectiveOn: limitEffective,
        expiresOn: null,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Limit proposed. A different platform admin publishes it.");
    await load();
    }, "limit");
  }

  async function publishLimit(limitId: string): Promise<void> {
    await saveLock.run(async () => {
    const result = await apiRequest(`/customer-sending-limits/${limitId}/publication`, session.token, { method: "POST" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Individual limit published.");
    await load();
    }, limitId);
  }

  async function addPhone(event: FormEvent) {
    event.preventDefault();
    await saveLock.run(async () => {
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
    }, "phone");
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("invalid_request");
      return;
    }
    const contentType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    const chosenType = String(form.get("documentType"));
    const expiryDate = String(form.get("expiryDate") || "").trim();
    if (chosenType === "PASSPORT" && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      setError("Enter the passport expiry date.");
      return;
    }
    await saveLock.run(async () => {
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `/customers/${customerId}/documents`,
      session.token,
      {
        method: "POST",
        body: JSON.stringify({
          documentType: chosenType,
          issuingCountry: String(form.get("issuingCountry")),
          expiryDate: expiryDate || undefined,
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
    setDocumentType("PASSPORT");
    formElement.reset();
    if (!uploaded.ok) {
      setError(uploaded.error);
      return;
    }
    setNotice(`Upload stored with scan ${uploaded.data.scanStatus}.`);
    await load();
    }, "upload");
  }

  async function review(documentId: string, decision: "APPROVED" | "REJECTED") {
    await saveLock.run(async () => {
    const result = await apiRequest(`/customers/${customerId}/documents/${documentId}/review`, session.token, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
    }, `${documentId}:${decision}`);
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
      {!loaded && !error ? <LoadingState label="Loading the customer." /> : null}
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
          void saveLock.run(() => load(query), "search");
        }}
      >
        <label>
          Search your transfers for this person
          <input value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button type="submit" {...saveControl(saveLock.busy("search"), saveLock.pending)}>
          {saveLock.busy("search") ? "Loading..." : "Search"}
        </button>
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
                {formatMinor(transfer.sourceAmountMinor, transfer.currencyCode)} · {transfer.notice ?? transfer.status} ·{" "}
                {transfer.customerRole}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <section>
        <h2>Compliance · Individual sending limits</h2>
        {limits ? (
          <>
            <p>{limits.notice}</p>
            <p>{limits.thresholdMeaning}</p>
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Regional value</th>
                  <th>Individual value</th>
                  <th>Effective value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Single transfer</td>
                  <td>{limitText(limits.single)}</td>
                  <td>{limits.single.individual === null ? "Uses regional policy" : limits.single.individual}</td>
                  <td>{limitText(limits.single, true)}</td>
                </tr>
                <tr>
                  <td>Calendar month</td>
                  <td>{limitText(limits.monthly)}</td>
                  <td>{limits.monthly.individual === null ? "Uses regional policy" : limits.monthly.individual}</td>
                  <td>{limitText(limits.monthly, true)}</td>
                </tr>
              </tbody>
            </table>
          </>
        ) : null}
        {compliance ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void proposeLimit();
            }}
          >
            <p>A customer limit can only tighten the regional policy. Leave a check blank to keep the regional value.</p>
            <label>
              Stricter monthly amount in minor units
              <input value={limitMonthly} onChange={(event) => setLimitMonthly(event.target.value)} inputMode="numeric" />
            </label>
            <label>
              Reason
              <input value={limitReason} onChange={(event) => setLimitReason(event.target.value)} required />
            </label>
            <label>
              Effective date
              <input value={limitEffective} onChange={(event) => setLimitEffective(event.target.value)} placeholder="YYYY-MM-DD" required />
            </label>
            <button type="submit" {...saveControl(saveLock.busy("limit"), saveLock.pending)}>
              {saveLock.busy("limit") ? "Saving..." : "Propose limit"}
            </button>
            {limits?.drafts.map((draft) => (
              <p key={draft.id}>
                Draft monthly {draft.monthlyAmountMinor ?? "regional"} · {draft.reason}
                {draft.createdById === session.principal?.appUserId ? null : (
                  <button type="button" {...saveControl(saveLock.busy(draft.id), saveLock.pending)} onClick={() => void publishLimit(draft.id)}>
                    {saveLock.busy(draft.id) ? "Publishing..." : "Publish"}
                  </button>
                )}
              </p>
            ))}
          </form>
        ) : null}
      </section>

      <form onSubmit={addPhone}>
        <h2>Active mobile number</h2>
        <label>
          Number
          <input value={phone} onChange={(event) => setPhone(event.target.value)} required />
        </label>
        <button type="submit" {...saveControl(saveLock.busy("phone"), saveLock.pending)}>
          {saveLock.busy("phone") ? "Saving..." : "Make this the active contact"}
        </button>
      </form>

      <form onSubmit={upload}>
        <h2>Document</h2>
        <p className="hint">A profile does not open the file. Upload keeps the number off this page after you send it. A passport needs an expiry date. Other documents can leave that date blank. A clean upload becomes this customer's one active document. The earlier file stays and is no longer active.</p>
        <label>
          Type
          <select name="documentType" value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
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
          Expiry date
          <input name="expiryDate" type="date" required={documentType === "PASSPORT"} />
        </label>
        <label>
          File
          <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required />
        </label>
        <button type="submit" {...saveControl(saveLock.busy("upload"), saveLock.pending)}>
          {saveLock.busy("upload") ? "Saving..." : "Upload"}
        </button>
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
                <button type="button" {...saveControl(saveLock.busy(`${document.id}:APPROVED`), saveLock.pending)} onClick={() => void review(document.id, "APPROVED")}>
                  {saveLock.busy(`${document.id}:APPROVED`) ? "Saving..." : "Approve"}
                </button>
                <button type="button" {...saveControl(saveLock.busy(`${document.id}:REJECTED`), saveLock.pending)} onClick={() => void review(document.id, "REJECTED")}>
                  {saveLock.busy(`${document.id}:REJECTED`) ? "Saving..." : "Reject"}
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function limitText(side: LimitSide, effective = false): string {
  if (side.regionalMode === "MISSING") {
    return "Not configured";
  }
  const amount = effective ? side.effective : side.regional;
  if (side.regionalMode === "NO_THRESHOLD" && amount === null) {
    return "No threshold";
  }
  return amount === null ? "No threshold" : String(amount);
}
