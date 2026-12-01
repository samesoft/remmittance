"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";

type Field = {
  fieldKey: string;
  label: string;
  effectiveRequirement: "required" | "optional" | "hidden";
  conditionEquals: string | null;
};

type FormPreview = {
  id: string;
  title: string;
  status: string;
  versionNumber: number;
  demonstration: boolean;
  scopeCountry: string | null;
  scopeRegion: string | null;
  intakeRole: string;
  fields: Field[];
};

export function CustomerFormPreview({
  token,
  formId,
  title,
}: {
  token: string;
  formId: string;
  title: string;
}) {
  const [employmentStatus, setEmploymentStatus] = useState("employed");
  const [form, setForm] = useState<FormPreview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void apiRequest<FormPreview>(
      `/customer-forms/${formId}?employmentStatus=${encodeURIComponent(employmentStatus)}`,
      token,
    ).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setForm(result.data);
    });
  }, [employmentStatus, formId, token]);

  const employer = form?.fields.find((field) => field.fieldKey === "employer_name");
  const visible = form?.fields.filter((field) => field.effectiveRequirement !== "hidden") ?? [];

  return (
    <section>
      <h2>{title}</h2>
      {form?.demonstration ? (
        <p className="hint">Demonstration template. This is not a statement of legal requirements.</p>
      ) : null}
      <p className="hint">
        Version {form?.versionNumber ?? "…"} · {form?.status ?? "Loading"} · residence {form?.scopeCountry ?? "fallback"}
        {form?.scopeRegion ? `, ${form.scopeRegion}` : ""} · {form?.intakeRole}
      </p>
      <label>
        Employment status
        <select value={employmentStatus} onChange={(event) => setEmploymentStatus(event.target.value)}>
          <option value="employed">Employed</option>
          <option value="unemployed">Unemployed</option>
          <option value="self_employed">Self-employed</option>
          <option value="student">Student</option>
          <option value="retired">Retired</option>
          <option value="other">Other</option>
        </select>
      </label>
      {error ? <p className="error">{error}</p> : null}
      <ul className="plain">
        {visible.map((field) => (
          <li key={field.fieldKey}>
            {field.label}
            {field.effectiveRequirement === "required" ? " · Required" : " · Optional"}
          </li>
        ))}
      </ul>
      {employer?.effectiveRequirement === "required" ? (
        <p>Place of work is required because employment status is employed.</p>
      ) : (
        <p>Place of work is not asked for this choice. A hidden answer is not kept.</p>
      )}
      <label>
        First name
        <input placeholder="José" readOnly value="" />
      </label>
      <label>
        Middle name
        <input placeholder="María" readOnly value="" />
      </label>
      <label>
        Last name
        <input placeholder="Álvarez López" readOnly value="" />
      </label>
    </section>
  );
}
