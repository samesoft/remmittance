"use client";

import { useState } from "react";
import { apiBaseUrl } from "../../lib/api";
import { DocumentCapture } from "../document-capture";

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
};

const storageKey = "remit.intakeBrowser";

export default function IntakeOpenPage() {
  const [intake, setIntake] = useState<PublicIntake | null>(null);
  const [token, setToken] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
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
    setPending(false);
  }

  async function send(path: string, method: string): Promise<void> {
    setPending(true);
    setError("");
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-intake-token": token },
      body: JSON.stringify({ firstName, lastName, answers: intake?.answers ?? {}, confirmNames }),
      cache: "no-store",
    });
    setPending(false);
    if (!response.ok) {
      setError("The intake could not be saved.");
      return;
    }
    setIntake((await response.json()) as PublicIntake);
  }

  const visible = intake?.fields.filter((field) => field.effectiveRequirement !== "hidden") ?? [];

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
      {intake && !intake.submitted ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send("/intake-links/submission", "POST");
          }}
        >
          <ul className="plain">
            {visible.map((field) => (
              <li key={field.fieldKey}>{field.label}{field.effectiveRequirement === "required" ? " · Required" : ""}</li>
            ))}
          </ul>
          <DocumentCapture
            intakeToken={token}
            onReview={(review) => {
              const given = review.suggestions.find((field) => field.fieldKey === "given_names");
              const surname = review.suggestions.find((field) => field.fieldKey === "surname");
              if (given?.confidence === "high" && given.value) {
                setFirstName((current) => current || given.value || "");
              }
              if (surname?.confidence === "high" && surname.value) {
                setLastName((current) => current || surname.value || "");
              }
              setUncertain(review.suggestions.some((field) => field.confidence !== "high"));
            }}
          />
          <p>check spelling against your document</p>
          {uncertain ? <p>Check the highlighted values before continuing.</p> : null}
          <label>
            First name {uncertain ? "· Needs review" : ""}
            <input value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="off" />
          </label>
          <label>
            Last name {uncertain ? "· Needs review" : ""}
            <input value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="off" />
          </label>
          <label>
            <input type="checkbox" checked={confirmNames} onChange={(event) => setConfirmNames(event.target.checked)} />
            I confirm the first and last names
          </label>
          <div className="actions">
            <button type="button" disabled={pending} onClick={() => void send("/intake-links/session", "PUT")}>
              Save and resume later
            </button>
            <button type="submit" disabled={pending}>Submit</button>
          </div>
        </form>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}
