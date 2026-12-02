"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { apiRequest } from "../../../../lib/api";
import { useSession } from "../../../../lib/session";
import { Button, InlineAlert, PageHeader, StatusBadge } from "../../../../ui/components";
import { FormPage } from "../../../../ui/patterns";
import { statusTone } from "../../../../ui/status";
import { CustomerFormPreview } from "../preview";

type Field = {
  fieldKey: string;
  label: string;
  requirement: "REQUIRED" | "OPTIONAL" | "HIDDEN" | "CONDITIONAL";
  conditionField: string | null;
  conditionEquals: string | null;
};

type DocumentRule = { documentType: string; requirement: "REQUIRED" | "OPTIONAL"; sides?: "FRONT" | "FRONT_AND_BACK" };

type FormDetail = {
  id: string;
  title: string;
  status: "DRAFT" | "PUBLISHED";
  createdById: string;
  versionNumber: number;
  fields: Field[];
  documents: DocumentRule[];
};

const statuses = ["employed", "unemployed", "self_employed", "student", "retired", "other"] as const;

export default function CustomerFormDetailPage() {
  const session = useSession();
  const params = useParams<{ id: string }>();
  const [form, setForm] = useState<FormDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  function load(): void {
    if (!session.token || !params.id) {
      return;
    }
    void apiRequest<FormDetail>(`/customer-forms/${params.id}`, session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setForm(result.data);
    });
  }

  useEffect(() => {
    load();
  }, [session.token, params.id]);

  function updateField(fieldKey: string, patch: Partial<Field>): void {
    setForm((current) => current && {
      ...current,
      fields: current.fields.map((field) => field.fieldKey === fieldKey ? { ...field, ...patch } : field),
    });
  }

  async function save(): Promise<void> {
    if (!form) {
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<FormDetail>(`/customer-forms/${form.id}`, session.token, {
      method: "PUT",
      body: JSON.stringify({
        title: form.title,
        fields: form.fields.map((field) => ({
          fieldKey: field.fieldKey,
          label: field.label,
          requirement: field.requirement,
          conditionField: field.requirement === "CONDITIONAL" ? "employment_status" : null,
          conditionEquals: field.requirement === "CONDITIONAL" ? field.conditionEquals ?? "employed" : null,
        })),
        documents: form.documents,
      }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setForm(result.data);
    setNotice("Draft saved. Published versions stay unchanged.");
  }

  async function publish(): Promise<void> {
    if (!form) {
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<FormDetail>(`/customer-forms/${form.id}/publication`, session.token, { method: "POST" });
    setPending(false);
    if (!result.ok) {
      setError(result.error === "forbidden" ? "A different platform admin publishes this version." : result.error);
      return;
    }
    setForm(result.data);
    setNotice(`Published version ${result.data.versionNumber}.`);
  }

  async function revise(): Promise<void> {
    if (!form) {
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<FormDetail>(`/customer-forms/${form.id}/revision`, session.token, { method: "POST" });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.location.assign(`/platform/settings/customer-forms/${result.data.id}`);
  }

  const locked = form?.status === "PUBLISHED";
  const ownDraft = form?.createdById === session.principal?.appUserId;

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title={form?.title ?? "Customer form"}
          description={form ? `Version ${form.versionNumber}` : "Loading the form."}
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/settings/customer-forms">Customer forms</Link>
              </li>
              <li aria-current="page">{form?.title ?? "Form"}</li>
            </ol>
          }
          action={form ? <StatusBadge tone={statusTone(form.status)}>{form.status}</StatusBadge> : undefined}
        />
      }
    >
      <div className="ui-settings-split">
      <div>
      {locked ? <p>This published version is immutable. Editing creates a new draft and leaves open intakes on this version.</p> : null}
      {form && !locked ? (
        <form
          className="ui-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <table className="ui-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Label</th>
                <th>Requirement</th>
              </tr>
            </thead>
            <tbody>
              {form.fields.map((field) => (
                <tr key={field.fieldKey}>
                  <td><code>{field.fieldKey}</code></td>
                  <td>
                    <input
                      value={field.label}
                      onChange={(event) => updateField(field.fieldKey, { label: event.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      value={field.requirement}
                      disabled={field.fieldKey === "first_name" || field.fieldKey === "last_name"}
                      onChange={(event) => updateField(field.fieldKey, {
                        requirement: event.target.value as Field["requirement"],
                        conditionEquals: event.target.value === "CONDITIONAL" ? field.conditionEquals ?? "employed" : null,
                      })}
                    >
                      <option value="REQUIRED">Required</option>
                      <option value="OPTIONAL">Optional</option>
                      <option value="HIDDEN">Hidden</option>
                      <option value="CONDITIONAL">Required when</option>
                    </select>
                    {field.requirement === "CONDITIONAL" ? (
                      <select
                        value={field.conditionEquals ?? "employed"}
                        onChange={(event) => updateField(field.fieldKey, { conditionEquals: event.target.value })}
                      >
                        {statuses.map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {form.documents.length > 0 ? (
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Sides</th>
                </tr>
              </thead>
              <tbody>
                {form.documents.map((document) => (
                  <tr key={document.documentType}>
                    <td>{document.documentType}</td>
                    <td>
                      <select
                        value={document.sides ?? "FRONT"}
                        onChange={(event) => setForm((current) => current && {
                          ...current,
                          documents: current.documents.map((item) => item.documentType === document.documentType
                            ? { ...item, sides: event.target.value as DocumentRule["sides"] }
                            : item),
                        })}
                      >
                        <option value="FRONT">Front</option>
                        <option value="FRONT_AND_BACK">Front and back</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : "Save draft"}
          </Button>
        </form>
      ) : null}
      <div className="ui-form-actions">
        {form && !locked ? (
          <Button disabled={pending || ownDraft} onClick={() => void publish()}>
            Publish version
          </Button>
        ) : null}
        {locked ? (
          <Button disabled={pending} onClick={() => void revise()}>
            Edit as new draft
          </Button>
        ) : null}
      </div>
      {ownDraft && !locked ? <p className="ui-hint">A different platform admin publishes this version.</p> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      </div>
      {form ? <CustomerFormPreview token={session.token} formId={form.id} title="Customer view" /> : <div />}
      </div>
    </FormPage>
  );
}
