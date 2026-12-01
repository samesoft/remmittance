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
      header={
        <PageHeader
          title="Customer forms"
          description="A form is chosen from the country of residence, an optional residence region, and whether the person is the sender or the receiver. The phone prefix and the document issuing country do not choose it. First and last name are required on final submission. Draft answers may be incomplete."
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
        <EmptyState title="No customer forms yet" description="Add a demonstration template or publish a form for a country of residence." />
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
              scope: `${form.scopeCountry ?? "Fallback"}${form.scopeRegion ? ` / ${form.scopeRegion}` : ""} · ${form.intakeRole}`,
              version: String(form.versionNumber),
              status: <StatusBadge tone={statusTone(form.status)}>{form.status}</StatusBadge>,
            },
          }))}
        />
      )}
      {previews.map((form) => (
        <CustomerFormPreview key={form.id} token={session.token} formId={form.id} title={form.title} />
      ))}
    </ListPage>
  );
}
