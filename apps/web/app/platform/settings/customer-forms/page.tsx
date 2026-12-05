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
  countries?: string[];
  intakeRole: string;
  demonstration: boolean;
};

const previewForms: FormSummary[] = [
  {
    id: "preview-default",
    title: "Default sender",
    formKey: "default-sender",
    versionNumber: 1,
    status: "PUBLISHED",
    scopeCountry: null,
    scopeRegion: null,
    countries: [],
    intakeRole: "SENDER",
    demonstration: false,
  },
  {
    id: "preview-east",
    title: "East Africa sender",
    formKey: "east-africa",
    versionNumber: 1,
    status: "PUBLISHED",
    scopeCountry: null,
    scopeRegion: null,
    countries: ["KE", "SO"],
    intakeRole: "SENDER",
    demonstration: false,
  },
];

function scopeLabel(form: FormSummary): string {
  if (form.countries && form.countries.length > 0) {
    return `${form.countries.join(", ")} · ${form.intakeRole}`;
  }
  if (form.countries) {
    return `Default · ${form.intakeRole}`;
  }
  return form.scopeCountry
    ? `${form.scopeCountry}${form.scopeRegion ? ` / ${form.scopeRegion}` : ""} · ${form.intakeRole}`
    : `Default · ${form.intakeRole}`;
}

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
    if (entryPreview) {
      setForms(previewForms);
      return;
    }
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
          description="One form can be shared by several countries. A country with no form uses the default form. Saving a published form updates that form, including open registrations."
          action={
            entryPreview ? undefined : (
              <Button disabled={pending} onClick={() => void createDemonstrations()}>
                Add demonstration templates
              </Button>
            )
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {forms.length === 0 ? (
        <EmptyState title="No customer forms yet" description="Publish a default sender form. Assign countries when they should share a different form." />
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
              scope: scopeLabel(form),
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
