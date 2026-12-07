"use client";

import { useEffect, useState } from "react";
import { apiBaseUrl } from "../../lib/api";
import { countryOptions, type CountryOption } from "../../lib/countries";
import { entryPreview } from "../../ui/preview-principals";
import { DocumentCapture } from "../document-capture";

type Suggestion = { fieldKey: string; value: string | null; confidence: string };

type Field = {
  fieldKey: string;
  label: string;
  effectiveRequirement: "required" | "optional" | "hidden";
};

type PublicIntake = {
  submitted: boolean;
  replayed: boolean;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  fields: Field[];
  answers: Record<string, string>;
  residenceCountry?: string | null;
};

const storageKey = "remit.intakeBrowser";

export default function IntakeOpenPage() {
  const [intake, setIntake] = useState<PublicIntake | null>(null);
  const [token, setToken] = useState("");
  const [firstName, setFirstName] = useState("");
  const [residenceCountry, setResidenceCountry] = useState("");
  const [countries, setCountries] = useState<CountryOption[]>([]);
  useEffect(() => {
    setCountries(countryOptions());
  }, []);
  const [lastName, setLastName] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmNames, setConfirmNames] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  async function load(browserToken: string): Promise<void> {
    const response = await fetch(`${apiBaseUrl()}/intake-links/session`, {
      headers: { "x-intake-token": browserToken },
      cache: "no-store",
    });
    if (!response.ok) {
      window.sessionStorage.removeItem(storageKey);
      setToken("");
      setError("This intake link is no longer available.");
      return;
    }
    const body = (await response.json()) as PublicIntake;
    setToken(browserToken);
    setIntake(body);
    setFirstName(body.firstName ?? "");
    setLastName(body.lastName ?? "");
    setAnswers(body.answers ?? {});
    setResidenceCountry(body.residenceCountry ?? "");
  }

  async function continueIntake(): Promise<void> {
    setPending(true);
    setError("");
    const saved = window.sessionStorage.getItem(storageKey) ?? "";
    if (saved) {
      await load(saved);
      setPending(false);
      return;
    }
    const secret = window.location.hash.replace(/^#/, "").trim();
    if (!secret) {
      setError("Open the link from the message, then continue.");
      setPending(false);
      return;
    }
    const response = await fetch(`${apiBaseUrl()}/intake-links/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret }),
      cache: "no-store",
    });
    window.history.replaceState(null, "", window.location.pathname);
    if (!response.ok) {
      setError("This intake link is no longer available.");
      setPending(false);
      return;
    }
    const body = (await response.json()) as { browserToken: string; intake: PublicIntake };
    window.sessionStorage.setItem(storageKey, body.browserToken);
    setToken(body.browserToken);
    setIntake(body.intake);
    setFirstName(body.intake.firstName ?? "");
    setLastName(body.intake.lastName ?? "");
    setAnswers(body.intake.answers ?? {});
    setResidenceCountry(body.intake.residenceCountry ?? "");
    setPending(false);
  }

  function applyPhoto(review: { suggestions: Suggestion[] }, sendToDesk: boolean): void {
    const read = (key: string) => review.suggestions.find((field) => field.fieldKey === key)?.value ?? "";
    const nextFirst = read("given_names") || firstName;
    const nextLast = read("surname") || lastName;
    const nextAnswers = { ...answers };
    const born = read("date_of_birth");
    if (/^\d{4}-\d{2}-\d{2}$/.test(born)) {
      nextAnswers.date_of_birth = born;
    }
    setFirstName(nextFirst);
    setLastName(nextLast);
    setAnswers(nextAnswers);
    setUncertain(review.suggestions.some((field) => field.confidence !== "high" || !field.value));
    if (!sendToDesk || (!read("given_names") && !read("surname") && !born)) {
      return;
    }
    if (!token) {
      setNotice("This preview filled the boxes from the photo. A live link sends them to the desk.");
      return;
    }
    void save("/intake-links/session", "PUT", nextFirst, nextLast, nextAnswers, "The details from the photo were sent.");
  }

  async function save(path: string, method: string, given = firstName, family = lastName, nextAnswers = answers, done = ""): Promise<void> {
    if (method === "POST" && !/^[A-Z]{2}$/.test(residenceCountry)) {
      setError("Country is required.");
      return;
    }
    setPending(true);
    setError("");
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-intake-token": token },
      body: JSON.stringify({
        firstName: given,
        lastName: family,
        answers: nextAnswers,
        confirmNames,
        residenceCountry: residenceCountry || null,
      }),
      cache: "no-store",
    });
    setPending(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { field?: string } | null;
      setError(body?.field === "residenceCountry" ? "Country is required." : "The intake could not be saved.");
      return;
    }
    const body = (await response.json()) as PublicIntake;
    setIntake(body);
    setAnswers(body.answers ?? nextAnswers);
    if (done) {
      setNotice(done);
    }
  }

  const listed = intake?.fields.filter((field) => field.effectiveRequirement !== "hidden") ?? [];
  const visible = listed.length > 0 ? listed : entryPreview && !intake ? previewFields : [];

  return (
    <main>
      <p className="eyebrow">Customer intake</p>
      <h1>Continue your intake</h1>
      <p>This page belongs to the remittance service that sent the message. It does not show an existing customer profile, documents, or transfers.</p>
      {!intake ? (
        <button type="button" disabled={pending} onClick={() => void continueIntake()}>
          Continue
        </button>
      ) : null}
      {intake?.submitted ? <p>{intake.replayed ? "This intake was already submitted." : "Submitted."}</p> : null}
      {(intake && !intake.submitted) || (entryPreview && !intake) ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save("/intake-links/submission", "POST", firstName, lastName, answers, "Submitted.");
          }}
        >
          <DocumentCapture
            intakeToken={token}
            cameraOnly
            onReview={(review) => applyPhoto(review, false)}
            onUploaded={(review) => applyPhoto(review, true)}
          />
          <p>Check the spelling against your document.</p>
          <label>
            Country · Required
            <select required value={residenceCountry} onChange={(event) => setResidenceCountry(event.target.value)}>
              <option value="">Choose</option>
              {countries.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          {uncertain ? <p>Check the highlighted values before continuing.</p> : null}
          {visible.map((field) => (
            <PhotoField
              key={field.fieldKey}
              field={field}
              firstName={firstName}
              lastName={lastName}
              value={answers[field.fieldKey] ?? ""}
              uncertain={uncertain}
              onFirstName={setFirstName}
              onLastName={setLastName}
              onAnswer={(next) => setAnswers((current) => ({ ...current, [field.fieldKey]: next }))}
            />
          ))}
          <label className="inline">
            <input type="checkbox" checked={confirmNames} onChange={(event) => setConfirmNames(event.target.checked)} />
            I confirm the first and last names
          </label>
          <div className="actions">
            <button type="button" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined} onClick={() => void save("/intake-links/session", "PUT")}>
              {pending ? "Saving..." : "Save and resume later"}
            </button>
            <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined}>
              {pending ? "Saving..." : "Submit"}
            </button>
          </div>
        </form>
      ) : null}
      {notice ? <p>{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}

const previewFields: Field[] = [
  { fieldKey: "first_name", label: "First name", effectiveRequirement: "required" },
  { fieldKey: "last_name", label: "Last name", effectiveRequirement: "required" },
  { fieldKey: "date_of_birth", label: "Date of birth", effectiveRequirement: "optional" },
];

function PhotoField({
  field,
  firstName,
  lastName,
  value,
  uncertain,
  onFirstName,
  onLastName,
  onAnswer,
}: {
  field: Field;
  firstName: string;
  lastName: string;
  value: string;
  uncertain: boolean;
  onFirstName: (value: string) => void;
  onLastName: (value: string) => void;
  onAnswer: (value: string) => void;
}) {
  if (field.fieldKey === "residential_address") {
    return null;
  }
  const mark = field.effectiveRequirement === "required" ? " · Required" : "";
  const review = uncertain && (field.fieldKey === "first_name" || field.fieldKey === "last_name") ? " · Needs review" : "";
  if (field.fieldKey === "first_name" || field.fieldKey === "last_name") {
    const current = field.fieldKey === "first_name" ? firstName : lastName;
    return (
      <label>
        {field.label}{mark}{review}
        <input
          value={current}
          autoComplete={field.fieldKey === "first_name" ? "given-name" : "family-name"}
          onChange={(event) => (field.fieldKey === "first_name" ? onFirstName(event.target.value) : onLastName(event.target.value))}
        />
      </label>
    );
  }
  if (field.fieldKey === "date_of_birth") {
    return (
      <label>
        {field.label}{mark}
        <input type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""} onChange={(event) => onAnswer(event.target.value)} />
      </label>
    );
  }
  if (field.fieldKey === "employment_status") {
    return (
      <label>
        {field.label}{mark}
        <select value={value} onChange={(event) => onAnswer(event.target.value)}>
          <option value="">Choose</option>
          <option value="employed">Employed</option>
          <option value="unemployed">Unemployed</option>
          <option value="self_employed">Self-employed</option>
          <option value="student">Student</option>
          <option value="retired">Retired</option>
          <option value="other">Other</option>
        </select>
      </label>
    );
  }
  return (
    <label>
      {field.label}{mark}
      <input value={value} onChange={(event) => onAnswer(event.target.value)} />
    </label>
  );
}
