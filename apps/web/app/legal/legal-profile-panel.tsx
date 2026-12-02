"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api";
import { countryOptions } from "../lib/countries";
import { Button, InlineAlert, StatusBadge } from "../ui/components";
import { statusTone } from "../ui/status";

type Item = {
  kind: string;
  code: string;
  requirement: string;
  appliesBecause: string;
  missing: boolean;
};

type Setup = {
  displayStatus: string;
  canEdit: boolean;
  canReview: boolean;
  receiptName: string | null;
  approvedLegalName: string | null;
  draft: {
    legalName: string | null;
    tradingName: string | null;
    outletName: string | null;
    legalRelationship: string | null;
    email: string | null;
    phone: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    region: string | null;
    postalCode: string | null;
    countryCode: string | null;
    operatingCountry: string | null;
  };
  checklist: {
    outcome: string;
    noDocumentsRequired: boolean;
    expiryRestriction: string;
    items: Item[];
  };
  registrations: Array<{ id: string; registrationType: string; identifier: string; expiresOn: string | null }>;
  documents: Array<{ id: string; documentCode: string; scanStatus: string }>;
};

type Props = {
  token: string;
  path: string;
  kind: "main" | "sub";
};

export function LegalProfilePanel({ token, path, kind }: Props) {
  const countries = useMemo(() => countryOptions(), []);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [fileCode, setFileCode] = useState("");

  async function load(): Promise<void> {
    const result = await apiRequest<Setup>(path, token);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSetup(result.data);
    setError("");
  }

  useEffect(() => {
    if (token) {
      void load();
    }
  }, [token, path]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!setup) {
      return;
    }
    const result = await apiRequest<Setup>(path, token, {
      method: "PUT",
      body: JSON.stringify(setup.draft),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSetup(result.data);
  }

  async function addRegistration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await apiRequest<Setup>(`${path}/registrations`, token, {
      method: "POST",
      body: JSON.stringify({
        registrationType: String(form.get("registrationType") ?? ""),
        issuingAuthority: String(form.get("issuingAuthority") ?? ""),
        identifier: String(form.get("identifier") ?? ""),
        expiresOn: String(form.get("expiresOn") ?? "") || null,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSetup(result.data);
  }

  async function upload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return;
    }
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `${path.replace("/legal-setup", "")}/agent-documents`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          documentCode: fileCode,
          fileName: file.name,
          contentType: file.type,
          byteSize: file.size,
        }),
      },
    );
    if (!opened.ok) {
      setError(opened.error);
      return;
    }
    const bytes = await file.arrayBuffer();
    const stored = await apiRequest<{ scanStatus: string }>("/agent-document-uploads", token, {
      method: "PUT",
      body: bytes,
      headers: { "content-type": file.type, "upload-token": opened.data.uploadToken },
    });
    if (!stored.ok) {
      setError(stored.error);
      return;
    }
    await load();
  }

  async function post(suffix: string, body?: unknown): Promise<void> {
    const result = await apiRequest<Setup>(`${path}${suffix}`, token, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSetup(result.data);
  }

  if (!setup) {
    return <p>{error || "Loading the legal profile."}</p>;
  }
  const draft = setup.draft;
  const documentsRequested = setup.checklist.items.filter((item) => item.kind === "DOCUMENT");
  const registrationsRequested = setup.checklist.items.filter((item) => item.kind === "REGISTRATION");
  const missing = setup.checklist.items.filter((item) => item.missing);

  return (
    <section>
      <p>
        Status: <StatusBadge tone={statusTone(setup.displayStatus)}>{setup.displayStatus}</StatusBadge>
      </p>
      {setup.receiptName ? <p>Receipt name: {setup.receiptName}</p> : <p>Receipt name stays on the last approved profile.</p>}
      {setup.approvedLegalName && draft.legalName && draft.legalName !== setup.approvedLegalName ? (
        <p>The draft name is waiting for review. Receipts keep {setup.approvedLegalName}.</p>
      ) : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <form className="ui-form" onSubmit={(event) => void save(event)}>
        {kind === "sub" ? (
          <label>
            Legal relationship
            <select
              value={draft.legalRelationship ?? ""}
              onChange={(event) => setSetup({ ...setup, draft: { ...draft, legalRelationship: event.target.value || null } })}
            >
              <option value="">Choose</option>
              <option value="BRANCH_OF_MAIN_AGENT">Branch of the main agent</option>
              <option value="SEPARATELY_REGISTERED_SUB_AGENT">Separately registered</option>
            </select>
          </label>
        ) : null}
        {kind === "sub" ? (
          <label>
            Outlet name
            <input value={draft.outletName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, outletName: event.target.value } })} />
          </label>
        ) : null}
        {draft.legalRelationship !== "BRANCH_OF_MAIN_AGENT" ? (
          <label>
            Legal name
            <input value={draft.legalName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, legalName: event.target.value } })} />
          </label>
        ) : (
          <p>This outlet uses the main agent's legal identity. Its own permit can still be recorded.</p>
        )}
        <label>
          Trading name
          <input value={draft.tradingName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, tradingName: event.target.value } })} />
        </label>
        <label>
          Email
          <input value={draft.email ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, email: event.target.value } })} />
        </label>
        <label>
          Phone
          <input value={draft.phone ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, phone: event.target.value } })} />
        </label>
        <label>
          Address
          <input value={draft.addressLine1 ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, addressLine1: event.target.value } })} />
        </label>
        <label>
          Locality
          <input value={draft.locality ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, locality: event.target.value } })} />
        </label>
        <label>
          Region
          <input value={draft.region ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, region: event.target.value } })} />
        </label>
        <label>
          {kind === "sub" ? "Operating country" : "Registration country"}
          {kind === "sub" ? (
            <select
              value={draft.countryCode ?? ""}
              onChange={(event) => setSetup({ ...setup, draft: { ...draft, countryCode: event.target.value } })}
            >
              <option value="">Not set</option>
              {countries.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
          ) : (
            <input value={draft.countryCode ?? ""} maxLength={2} onChange={(event) => setSetup({ ...setup, draft: { ...draft, countryCode: event.target.value.toUpperCase() } })} />
          )}
        </label>
        {kind === "main" ? (
          <label>
            Operating country
            <select
              value={draft.operatingCountry ?? ""}
              onChange={(event) => setSetup({ ...setup, draft: { ...draft, operatingCountry: event.target.value || null } })}
            >
              <option value="">Not set</option>
              {countries.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        {setup.canEdit ? <Button type="submit">Save draft</Button> : null}
      </form>
      <h3>Checklist</h3>
      {setup.checklist.outcome === "setup_required" ? <p>Choose the country and, for an outlet, the legal relationship.</p> : null}
      {setup.checklist.outcome === "configuration_needed" ? <p>Configuration needed. No published rule matches this location.</p> : null}
      {setup.checklist.noDocumentsRequired ? <p>This jurisdiction has an approved rule that no documents are required.</p> : null}
      {missing.length > 0 ? <p>Missing: {missing.map((item) => item.code).join(", ")}</p> : null}
      <ul>
        {setup.checklist.items.map((item) => (
          <li key={`${item.kind}-${item.code}`}>
            {item.code} · {item.requirement.toLowerCase()} · applies because of {item.appliesBecause.toLowerCase()}
            {item.missing ? " · missing" : ""}
          </li>
        ))}
      </ul>
      {setup.canEdit && registrationsRequested.length > 0 ? (
        <form className="ui-form" onSubmit={(event) => void addRegistration(event)}>
          <label>
            Registration
            <select name="registrationType" defaultValue={registrationsRequested[0]?.code}>
              {registrationsRequested.map((item) => (
                <option key={item.code} value={item.code}>{item.code}</option>
              ))}
            </select>
          </label>
          <label>
            Issuing authority
            <input name="issuingAuthority" required />
          </label>
          <label>
            Identifier
            <input name="identifier" required />
          </label>
          <label>
            Expiry
            <input name="expiresOn" type="date" />
          </label>
          <Button type="submit">Save registration</Button>
        </form>
      ) : null}
      {setup.registrations.map((row) => (
        <p key={row.id}>{row.registrationType} {row.identifier}{row.expiresOn ? ` · expires ${row.expiresOn}` : ""}</p>
      ))}
      {setup.canEdit && documentsRequested.length > 0 && !setup.checklist.noDocumentsRequired ? (
        <form className="ui-form" onSubmit={(event) => void upload(event)}>
          <label>
            Evidence
            <select value={fileCode} onChange={(event) => setFileCode(event.target.value)}>
              <option value="">Choose</option>
              {documentsRequested.map((item) => (
                <option key={item.code} value={item.code}>{item.code}</option>
              ))}
            </select>
          </label>
          <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
          <Button type="submit">Upload evidence</Button>
        </form>
      ) : null}
      {setup.documents.map((row) => (
        <p key={row.id}>{row.documentCode} · {row.scanStatus}</p>
      ))}
      {setup.checklist.expiryRestriction === "BLOCK_NEW_TRANSFERS" ? (
        <p>An expired required permit blocks new transfers. Earlier transfers stay on record.</p>
      ) : null}
      {setup.canEdit ? <Button onClick={() => void post("/submission")}>Submit for review</Button> : null}
      {setup.canReview ? (
        <div className="ui-form-actions">
          <Button onClick={() => void post("/decision", { decision: "APPROVED" })}>Approve</Button>
          <Button variant="secondary" onClick={() => void post("/decision", { decision: "CHANGES_REQUESTED", note: "Please correct the profile." })}>Request changes</Button>
        </div>
      ) : null}
    </section>
  );
}
