"use client";

import { useEffect, useState } from "react";
import { apiBaseUrl } from "../../lib/api";
import { countryOptions, type CountryOption } from "../../lib/countries";
import { entryPreview } from "../../ui/preview-principals";
import { splitGivenNames } from "../capture-photo";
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
  const [middleName, setMiddleName] = useState("");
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
    setMiddleName(body.middleName ?? "");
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
    setMiddleName(body.intake.middleName ?? "");
    setLastName(body.intake.lastName ?? "");
    setAnswers(body.intake.answers ?? {});
    setResidenceCountry(body.intake.residenceCountry ?? "");
    setPending(false);
  }

  function applyPhoto(review: { suggestions: Suggestion[] }, sendToDesk: boolean): void {
    const read = (key: string) => review.suggestions.find((field) => field.fieldKey === key)?.value?.trim() ?? "";
    const given = read("given_names");
    const surname = read("surname");
    const born = read("date_of_birth");
    if (!given && !surname && !born) {
      return;
    }
    const middleShown = (intake?.fields ?? []).some((field) => field.fieldKey === "middle_name" && field.effectiveRequirement !== "hidden");
    const split = given ? splitGivenNames(given) : null;
    const nextFirst = given ? (middleShown ? split?.firstName || given : given) : firstName;
    const nextMiddle = middleShown && split?.middleName ? split.middleName : middleName;
    const nextLast = surname || lastName;
    const nextAnswers = { ...answers };
    if (/^\d{4}-\d{2}-\d{2}$/.test(born)) {
      nextAnswers.date_of_birth = born;
    }
    setFirstName(nextFirst);
    setMiddleName(nextMiddle);
    setLastName(nextLast);
    setAnswers(nextAnswers);
    setUncertain(review.suggestions.some((field) => field.confidence !== "high" || !field.value));
    if (!sendToDesk) {
      return;
    }
    if (!token) {
      setNotice("This preview filled the boxes from the photo. A live link sends them to the desk.");
      return;
    }
    void save("/intake-links/session", "PUT", nextFirst, nextMiddle, nextLast, nextAnswers, "The details from the photo were sent.");
  }

  async function save(
    path: string,
    method: string,
    given = firstName,
    middle = middleName,
    family = lastName,
    nextAnswers = answers,
    done = "",
  ): Promise<void> {
    setPending(true);
    setError("");
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-intake-token": token },
      body: JSON.stringify({
        firstName: given,
        middleName: middle,
        lastName: family,
        answers: storedAnswers(nextAnswers),
        confirmNames,
      }),
      cache: "no-store",
    });
    setPending(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { field?: string } | null;
      setError(body?.field === "residenceCountry"
        ? "This agent has no country. The desk sets the branch country or the main agent country before a sender can be saved."
        : "The intake could not be saved.");
      return;
    }
    const body = (await response.json()) as PublicIntake;
    setIntake(body);
    setFirstName(body.firstName ?? "");
    setMiddleName(body.middleName ?? "");
    setLastName(body.lastName ?? "");
    setResidenceCountry(body.residenceCountry ?? "");
    setAnswers(body.answers ?? storedAnswers(nextAnswers));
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
            void save("/intake-links/submission", "POST", firstName, middleName, lastName, answers, "Submitted.");
          }}
        >
          <DocumentCapture
            intakeToken={token}
            cameraOnly
            onReview={(review) => applyPhoto(review, false)}
            onUploaded={(review) => applyPhoto(review, true)}
          />
          <p>Check the spelling against your document.</p>
          {residenceCountry ? <p>Country · {countries.find((item) => item.code === residenceCountry)?.name ?? residenceCountry}</p> : null}
          {uncertain ? <p>Check the highlighted values before continuing.</p> : null}
          {visible.map((field) => (
            <PhotoField
              key={field.fieldKey}
              field={field}
              firstName={firstName}
              middleName={middleName}
              lastName={lastName}
              value={answers[field.fieldKey] ?? ""}
              uncertain={uncertain}
              onFirstName={setFirstName}
              onMiddleName={setMiddleName}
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

const storedAnswerKeys = new Set(["date_of_birth", "residential_address", "nationality", "occupation", "employment_status", "employer_name"]);

function storedAnswers(answers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(answers).filter(([key]) => storedAnswerKeys.has(key)));
}

const previewFields: Field[] = [
  { fieldKey: "first_name", label: "First name", effectiveRequirement: "required" },
  { fieldKey: "last_name", label: "Last name", effectiveRequirement: "required" },
  { fieldKey: "date_of_birth", label: "Date of birth", effectiveRequirement: "optional" },
];

function PhotoField({
  field,
  firstName,
  middleName,
  lastName,
  value,
  uncertain,
  onFirstName,
  onMiddleName,
  onLastName,
  onAnswer,
}: {
  field: Field;
  firstName: string;
  middleName: string;
  lastName: string;
  value: string;
  uncertain: boolean;
  onFirstName: (value: string) => void;
  onMiddleName: (value: string) => void;
  onLastName: (value: string) => void;
  onAnswer: (value: string) => void;
}) {
  if (field.fieldKey === "residential_address") {
    return null;
  }
  const mark = field.effectiveRequirement === "required" ? " · Required" : "";
  const review = uncertain && (field.fieldKey === "first_name" || field.fieldKey === "last_name") ? " · Needs review" : "";
  if (field.fieldKey === "middle_name") {
    return (
      <label>
        {field.label}{mark}
        <input value={middleName} autoComplete="additional-name" onChange={(event) => onMiddleName(event.target.value)} />
      </label>
    );
  }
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
