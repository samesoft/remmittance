"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, CheckboxField, DataTable, EmptyState, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";
import { statusTone } from "../../../ui/status";

type Requirement = {
  id: string;
  title: string;
  versionNumber: number;
  status: string;
  jurisdictionCountry: string;
  jurisdictionRegion: string | null;
  jurisdictionBasis: string;
  entityType: string;
  legalRelationship: string | null;
  noDocumentsRequired: boolean;
  demonstration: boolean;
  preview: { outcome: string; items: Array<{ kind: string; code: string; requirement: string }> };
};

export default function AgentRequirementsPage() {
  const session = useSession();
  const [rows, setRows] = useState<Requirement[]>([]);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [country, setCountry] = useState("");
  const [region, setRegion] = useState("");
  const [basis, setBasis] = useState("BUSINESS_REGISTRATION");
  const [entity, setEntity] = useState("MAIN_AGENT");
  const [relationship, setRelationship] = useState("");
  const [registrationCode, setRegistrationCode] = useState("BUSINESS_REGISTRATION");
  const [registrationNeed, setRegistrationNeed] = useState("REQUIRED");
  const [documentCode, setDocumentCode] = useState("");
  const [documentNeed, setDocumentNeed] = useState("OPTIONAL");
  const [noDocuments, setNoDocuments] = useState(false);
  const [expiryRestriction, setExpiryRestriction] = useState("NONE");
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  function load(): void {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    void apiRequest<Requirement[]>("/agent-requirements", session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setRows(result.data);
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [session.token, admin]);

  async function createDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (entryPreview) {
      setError("This preview does not save requirements.");
      return;
    }
    setError("");
    const items = [{ kind: "REGISTRATION", code: registrationCode, requirement: registrationNeed }];
    if (documentCode.trim()) {
      items.push({ kind: "DOCUMENT", code: documentCode.trim(), requirement: documentNeed });
    }
    const result = await apiRequest<Requirement>("/agent-requirements", session.token, {
      method: "POST",
      body: JSON.stringify({
        title,
        jurisdictionCountry: country.trim().toUpperCase(),
        jurisdictionRegion: region.trim() || null,
        jurisdictionBasis: basis,
        entityType: entity,
        legalRelationship: entity === "SUB_AGENT" ? relationship : null,
        noDocumentsRequired: noDocuments,
        expiryRestriction,
        demonstration: true,
        items,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTitle("");
    load();
  }

  return (
    <ListPage
      className="ui-settings"
      header={
        <PageHeader
          title="Agent requirements"
          description="These checklists are separate from customer forms. A country rule is the default. A region rule replaces it for that region. Publishing needs a different platform admin from the author. No matching rule means configuration is needed."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <div className="ui-settings-split">
      <form className="ui-form" onSubmit={(event) => void createDraft(event)}>
        <label>
          Title
          <input value={title} onChange={(event) => setTitle(event.target.value)} required />
        </label>
        <label>
          Country
          <input value={country} onChange={(event) => setCountry(event.target.value)} maxLength={2} required />
        </label>
        <label>
          Region
          <input value={region} onChange={(event) => setRegion(event.target.value)} />
        </label>
        <label>
          Basis
          <select value={basis} onChange={(event) => setBasis(event.target.value)}>
            <option value="BUSINESS_REGISTRATION">Business registration</option>
            <option value="OUTLET_OPERATION">Outlet operation</option>
          </select>
        </label>
        <label>
          Entity
          <select value={entity} onChange={(event) => setEntity(event.target.value)}>
            <option value="MAIN_AGENT">Main agent</option>
            <option value="SUB_AGENT">Sub-agent</option>
          </select>
        </label>
        {entity === "SUB_AGENT" ? (
          <label>
            Legal relationship
            <select value={relationship} onChange={(event) => setRelationship(event.target.value)} required>
              <option value="">Choose</option>
              <option value="BRANCH_OF_MAIN_AGENT">Branch of the main agent</option>
              <option value="SEPARATELY_REGISTERED_SUB_AGENT">Separately registered</option>
            </select>
          </label>
        ) : null}
        <label>
          Registration code
          <input value={registrationCode} onChange={(event) => setRegistrationCode(event.target.value)} required />
        </label>
        <label>
          Registration
          <select value={registrationNeed} onChange={(event) => setRegistrationNeed(event.target.value)}>
            <option value="REQUIRED">Required</option>
            <option value="OPTIONAL">Optional</option>
            <option value="NOT_APPLICABLE">Not applicable</option>
          </select>
        </label>
        <label>
          Document code
          <input value={documentCode} onChange={(event) => setDocumentCode(event.target.value)} />
        </label>
        <label>
          Document
          <select value={documentNeed} onChange={(event) => setDocumentNeed(event.target.value)}>
            <option value="OPTIONAL">Optional</option>
            <option value="REQUIRED">Required</option>
            <option value="NOT_APPLICABLE">Not applicable</option>
          </select>
        </label>
        <CheckboxField id="no-documents" label="No documents required" checked={noDocuments} onChange={(event) => setNoDocuments(event.target.checked)} />
        <label>
          Expired permit
          <select value={expiryRestriction} onChange={(event) => setExpiryRestriction(event.target.value)}>
            <option value="NONE">Keep the record and allow new transfers</option>
            <option value="BLOCK_NEW_TRANSFERS">Block new transfers</option>
          </select>
        </label>
        <Button type="submit">Save draft</Button>
      </form>
      <div>
      {rows.length === 0 ? (
        <EmptyState title="No agent requirements yet" description="Save a draft checklist for a country. A region rule replaces the country rule for that region." />
      ) : (
        <DataTable
          caption="Agent requirements"
          columns={[
            { key: "rule", header: "Rule" },
            { key: "scope", header: "Scope" },
            { key: "status", header: "Status" },
            { key: "preview", header: "Preview" },
          ]}
          rows={rows.map((row) => ({
            id: row.id,
            cells: {
              rule: <Link href={`/platform/settings/agent-requirements/${row.id}`}>{row.title}</Link>,
              scope: `${row.jurisdictionCountry}${row.jurisdictionRegion ? ` ${row.jurisdictionRegion}` : ""} · ${row.entityType}${row.legalRelationship ? ` · ${row.legalRelationship}` : ""}`,
              status: <StatusBadge tone={statusTone(row.status)}>{`${row.status} · v${row.versionNumber}${row.demonstration ? " · demonstration" : ""}`}</StatusBadge>,
              preview: row.preview.outcome,
            },
          }))}
        />
      )}
      </div>
      </div>
    </ListPage>
  );
}
