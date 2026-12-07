"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, DataTable, EmptyState, FieldCaption, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";
import { entryPreview } from "../../../ui/preview-principals";
import { useSaveLock } from "../../../ui/use-save-lock";
import { statusTone } from "../../../ui/status";

type Requirement = {
  id: string;
  title: string;
  versionNumber: number;
  status: string;
  jurisdictionCountry: string | null;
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
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const saveLock = useSaveLock();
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
  const countries = useCountryCatalog(session.token);
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  function load(): void {
    if (entryPreview || !session.token || !admin) {
      setLoaded(true);
      return;
    }
    void apiRequest<Requirement[]>("/agent-requirements", session.token).then((result) => {
      setLoaded(true);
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
    await saveLock.run(async () => {
    const items = [{ kind: "REGISTRATION", code: registrationCode, requirement: registrationNeed }];
    if (documentCode.trim()) {
      items.push({ kind: "DOCUMENT", code: documentCode.trim(), requirement: documentNeed });
    }
    const result = await apiRequest<Requirement>("/agent-requirements", session.token, {
      method: "POST",
      body: JSON.stringify({
        title,
        jurisdictionCountry: country || null,
        jurisdictionRegion: country ? region.trim() || null : null,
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
    }, "draft");
  }

  return (
    <ListPage
      className="ui-settings"
      header={
        <PageHeader
          title="Agent requirements"
          description="These checklists are separate from customer forms. Leave Country blank for one default that covers every country. A country rule replaces that default. A region rule replaces the country rule for that region. The platform admin who writes a draft can publish it."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <div className="ui-settings-split">
      <form className="ui-form" onSubmit={(event) => void createDraft(event)}>
        <label>
          <FieldCaption mode="required">Title</FieldCaption>
          <input value={title} onChange={(event) => setTitle(event.target.value)} required />
        </label>
        <label title="Leave this blank to cover every country. Choose a country only when that country needs a different checklist.">
          <FieldCaption mode="optional">Country</FieldCaption>
          <select
            value={country}
            onChange={(event) => {
              setCountry(event.target.value);
              if (!event.target.value) {
                setRegion("");
              }
            }}
          >
            <option value="">All countries</option>
            {countries.map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </select>
        </label>
        <label title="Leave blank unless one region inside the chosen country needs a different checklist.">
          <FieldCaption mode="optional">Region</FieldCaption>
          <input value={region} onChange={(event) => setRegion(event.target.value)} disabled={!country} />
        </label>
        <label>
          <FieldCaption mode="required">Basis</FieldCaption>
          <select value={basis} onChange={(event) => setBasis(event.target.value)}>
            <option value="BUSINESS_REGISTRATION">Business registration</option>
            <option value="OUTLET_OPERATION">Outlet operation</option>
          </select>
        </label>
        <label>
          <FieldCaption mode="required">Entity</FieldCaption>
          <select value={entity} onChange={(event) => setEntity(event.target.value)}>
            <option value="MAIN_AGENT">Main agent</option>
            <option value="SUB_AGENT">Sub-agent</option>
          </select>
        </label>
        {entity === "SUB_AGENT" ? (
          <label>
            <FieldCaption mode="required">Legal relationship</FieldCaption>
            <select value={relationship} onChange={(event) => setRelationship(event.target.value)} required>
              <option value="">Choose</option>
              <option value="BRANCH_OF_MAIN_AGENT">Branch of the main agent</option>
              <option value="SEPARATELY_REGISTERED_SUB_AGENT">Separately registered</option>
            </select>
          </label>
        ) : null}
        <label>
          <FieldCaption mode="required">Registration code</FieldCaption>
          <input value={registrationCode} onChange={(event) => setRegistrationCode(event.target.value)} required />
        </label>
        <label>
          <FieldCaption mode="required">Registration</FieldCaption>
          <select value={registrationNeed} onChange={(event) => setRegistrationNeed(event.target.value)}>
            <option value="REQUIRED">Required</option>
            <option value="OPTIONAL">Optional</option>
            <option value="NOT_APPLICABLE">Not applicable</option>
          </select>
        </label>
        <label title="Leave blank when this rule has no document line.">
          <FieldCaption mode="optional">Document code</FieldCaption>
          <input value={documentCode} onChange={(event) => setDocumentCode(event.target.value)} />
        </label>
        <label title="Used only when Document code is filled in.">
          <FieldCaption mode="optional">Document</FieldCaption>
          <select value={documentNeed} onChange={(event) => setDocumentNeed(event.target.value)} disabled={documentCode.trim().length === 0}>
            <option value="OPTIONAL">Optional</option>
            <option value="REQUIRED">Required</option>
            <option value="NOT_APPLICABLE">Not applicable</option>
          </select>
        </label>
        <label className="ui-check" htmlFor="no-documents">
          <input id="no-documents" type="checkbox" checked={noDocuments} onChange={(event) => setNoDocuments(event.target.checked)} />
          <FieldCaption mode="optional">No documents required</FieldCaption>
        </label>
        <label title="The default keeps an expired permit on file and still allows new transfers.">
          <FieldCaption mode="optional">Expired permit</FieldCaption>
          <select value={expiryRestriction} onChange={(event) => setExpiryRestriction(event.target.value)}>
            <option value="NONE">Keep the record and allow new transfers</option>
            <option value="BLOCK_NEW_TRANSFERS">Block new transfers</option>
          </select>
        </label>
        <Button type="submit" pending={saveLock.busy("draft")} disabled={saveLock.pending}>
          {saveLock.busy("draft") ? "Saving..." : "Save draft"}
        </Button>
      </form>
      {admin && !entryPreview && !loaded && !error ? <LoadingState label="Loading agent requirements." /> : null}
      <div>
      {loaded && rows.length === 0 ? (
        <EmptyState title="No agent requirements yet" description="Save one default checklist. It covers every country until a country rule replaces it." />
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
              scope: `${row.jurisdictionCountry?.trim() || "All countries"}${row.jurisdictionRegion ? ` ${row.jurisdictionRegion}` : ""} · ${row.entityType}${row.legalRelationship ? ` · ${row.legalRelationship}` : ""}`,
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
