"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { apiRequest } from "../../../../lib/api";
import { useCountryCatalog, withSelectedCountry } from "../../../../lib/country-catalog";
import { useSession } from "../../../../lib/session";
import { Button, InlineAlert, PageHeader, StatusBadge } from "../../../../ui/components";
import { FormPage } from "../../../../ui/patterns";
import { entryPreview } from "../../../../ui/preview-principals";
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
  countries: string[];
  fields: Field[];
  documents: DocumentRule[];
};

const previewFields: Field[] = [
  { fieldKey: "first_name", label: "First name", requirement: "REQUIRED", conditionField: null, conditionEquals: null },
  { fieldKey: "last_name", label: "Last name", requirement: "REQUIRED", conditionField: null, conditionEquals: null },
  { fieldKey: "date_of_birth", label: "Date of birth", requirement: "OPTIONAL", conditionField: null, conditionEquals: null },
  { fieldKey: "nationality", label: "Nationality", requirement: "REQUIRED", conditionField: null, conditionEquals: null },
];

function previewForm(id: string): FormDetail {
  const shared = id === "preview-east";
  return {
    id,
    title: shared ? "East Africa sender" : "Default sender",
    status: "PUBLISHED",
    createdById: "preview",
    versionNumber: 1,
    countries: shared ? ["KE", "SO"] : [],
    fields: previewFields,
    documents: [],
  };
}

function saveError(error: string, field?: string): string {
  if (error === "country_assigned") {
    return field ? `${field} already uses another form.` : "That country already uses another form.";
  }
  if (error === "default_assigned") {
    return "A default form is already published.";
  }
  if (error === "immutable") {
    return "This published form could not be saved. Apply the customer-form database update, then try again.";
  }
  return error;
}

const statuses = ["employed", "unemployed", "self_employed", "student", "retired", "other"] as const;

export default function CustomerFormDetailPage() {
  const session = useSession();
  const params = useParams<{ id: string }>();
  const [form, setForm] = useState<FormDetail | null>(null);
  const [asDefault, setAsDefault] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [countryQuery, setCountryQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const countryCatalog = useCountryCatalog(session.token);
  const catalog = chosen.reduce((list, code) => withSelectedCountry(list, code), countryCatalog);

  function applyForm(next: FormDetail): void {
    const countries = next.countries ?? [];
    setForm({ ...next, countries });
    setAsDefault(countries.length === 0);
    setChosen(countries);
  }

  function load(): void {
    if (!params.id) {
      return;
    }
    if (entryPreview) {
      applyForm(previewForm(params.id));
      return;
    }
    if (!session.token) {
      return;
    }
    void apiRequest<FormDetail>(`/customer-forms/${params.id}`, session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      applyForm(result.data);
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

  function toggleCountry(code: string): void {
    setChosen((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code].sort());
  }

  async function save(): Promise<void> {
    if (!form) {
      return;
    }
    if (!asDefault && chosen.length === 0) {
      setError("Choose the countries that share this form, or mark it as the default.");
      setNotice("");
      return;
    }
    const countries = asDefault ? [] : chosen;
    if (entryPreview) {
      applyForm({ ...form, countries });
      setNotice(form.status === "PUBLISHED"
        ? "Saved. Open registrations use this form."
        : "Draft saved.");
      setError("");
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<FormDetail>(`/customer-forms/${form.id}`, session.token, {
      method: "PUT",
      body: JSON.stringify({
        title: form.title,
        countries,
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
      setError(saveError(result.error, result.field));
      return;
    }
    applyForm(result.data);
    setNotice(result.data.status === "PUBLISHED"
      ? "Saved. Open registrations use this form."
      : "Draft saved.");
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
      setError(result.error === "forbidden" ? "A different platform admin publishes this version." : saveError(result.error, result.field));
      return;
    }
    applyForm(result.data);
    setNotice(`Published version ${result.data.versionNumber}.`);
  }

  const ownDraft = form?.status === "DRAFT" && form.createdById === session.principal?.appUserId;
  const visibleCountries = catalog.filter((country) => {
    const query = countryQuery.trim().toLowerCase();
    return query.length === 0 || country.name.toLowerCase().includes(query) || country.code.toLowerCase().includes(query);
  });

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title={form?.title ?? "Customer form"}
          description={form ? `Version ${form.versionNumber}. Saving updates this form for new and open registrations.` : "Loading the form."}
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
      {form ? (
        <form
          className="ui-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={asDefault}
              onChange={(event) => setAsDefault(event.target.checked)}
            />
            {" "}Default form
          </label>
          <p className="ui-hint">
            The default form is used for every country that does not have its own form.
          </p>
          {asDefault ? null : (
            <>
              <p className="ui-hint">Choose every country that shares this form. Kenya and Somalia can use the same one.</p>
              <input
                value={countryQuery}
                placeholder="Find a country"
                onChange={(event) => setCountryQuery(event.target.value)}
              />
              <div className="country-checks">
                {visibleCountries.map((country) => (
                  <label key={country.code}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(country.code)}
                      onChange={() => toggleCountry(country.code)}
                    />
                    {" "}{country.name}
                  </label>
                ))}
              </div>
            </>
          )}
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
          <Button type="submit" pending={pending} disabled={pending}>
            {pending ? "Saving..." : form.status === "PUBLISHED" ? "Save form" : "Save draft"}
          </Button>
        </form>
      ) : null}
      <div className="ui-form-actions">
        {form?.status === "DRAFT" ? (
          <Button pending={pending} disabled={pending || ownDraft} onClick={() => void publish()}>
            {pending ? "Publishing..." : "Publish version"}
          </Button>
        ) : null}
      </div>
      {ownDraft ? <p className="ui-hint">A different platform admin publishes this version.</p> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      </div>
      {form && !entryPreview ? <CustomerFormPreview token={session.token} formId={form.id} title="Customer view" /> : <div />}
      </div>
    </FormPage>
  );
}
