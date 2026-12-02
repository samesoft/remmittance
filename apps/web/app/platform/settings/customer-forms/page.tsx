"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";
import { statusTone } from "../../../ui/status";
import { CustomerFormPreview } from "./preview";

type FormSummary = {
  id: string;
  title: string;
  formKey: string;
  versionNumber: number;
  status: string;
  scopeCountry: string | null;
  scopeRegion: string | null;
  intakeRole: string;
  demonstration: boolean;
};

export default function CustomerFormsPage() {
  const session = useSession();
  const [forms, setForms] = useState<FormSummary[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  function load(): void {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    void apiRequest<FormSummary[]>("/customer-forms", session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setForms(result.data);
    });
  }

  useEffect(() => {
    load();
  }, [session.token, admin]);

  async function createDemonstrations(): Promise<void> {
    setPending(true);
    setError("");
    const result = await apiRequest<FormSummary[]>("/customer-forms/demonstrations", session.token, { method: "POST" });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    load();
  }

  const previews = forms.filter((form) => form.demonstration && form.versionNumber === 1);

  return (
    <ListPage
      className="ui-settings"
      header={
        <PageHeader
          title="Customer forms"
          description="Publish one default sender form and country-specific sender forms. Registration uses the outlet's operating country, then the published default. A new publication does not change an intake that has already started."
          action={
            <Button disabled={pending} onClick={() => void createDemonstrations()}>
              Add demonstration templates
            </Button>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {forms.length === 0 ? (
        <EmptyState title="No customer forms yet" description="Publish a default sender form, or a sender form for an operating country." />
      ) : (
        <DataTable
          caption="Customer forms"
          columns={[
            { key: "form", header: "Form" },
            { key: "scope", header: "Scope" },
            { key: "version", header: "Version" },
            { key: "status", header: "Status" },
          ]}
          rows={forms.map((form) => ({
            id: form.id,
            cells: {
              form: (
                <>
                  <Link href={`/platform/settings/customer-forms/${form.id}`}>{form.title}</Link>
                  {form.demonstration ? " · Demonstration" : ""}
                </>
              ),
              scope: form.scopeCountry
                ? `${form.scopeCountry}${form.scopeRegion ? ` / ${form.scopeRegion}` : ""} · ${form.intakeRole}`
                : `Default · ${form.intakeRole}`,
              version: String(form.versionNumber),
              status: <StatusBadge tone={statusTone(form.status)}>{form.status}</StatusBadge>,
            },
          }))}
        />
      )}
      {previews.length > 0 ? (
        <div className="ui-settings-previews">
          {previews.map((form) => (
            <CustomerFormPreview key={form.id} token={session.token} formId={form.id} title={form.title} />
          ))}
        </div>
      ) : null}
    </ListPage>
  );
}
