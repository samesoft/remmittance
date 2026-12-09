"use client";

import { useEffect, useRef, useState } from "react";
import { apiBaseUrl } from "../lib/api";
import { countryOptions } from "../lib/countries";
import { splitGivenNames } from "./capture-photo";
import { DocumentCapture } from "./document-capture";
import { documentFacts, type ScanFact } from "./scan-facts";

type Suggestion = { fieldKey: string; value: string | null; confidence: string };
type Slot = { documentType: string; side: "FRONT" | "BACK"; quality: string };
type Review = { slots: Slot[]; suggestions: Suggestion[] };

type PublicIntake = {
  submitted: boolean;
  replayed: boolean;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  mobile: string | null;
};

const storageKey = "remit.intakeBrowser";

export function ScanIntake() {
  const [token, setToken] = useState("");
  const [mobile, setMobile] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [facts, setFacts] = useState<ScanFact[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    const secret = window.location.hash.replace(/^#/, "").trim();
    if (secret) {
      window.sessionStorage.removeItem(storageKey);
      void exchange(secret);
      return;
    }
    const saved = window.sessionStorage.getItem(storageKey) ?? "";
    if (saved) {
      void load(saved);
      return;
    }
    setError("Open the link from the message.");
  }, []);

  function remember(body: PublicIntake, browserToken: string): void {
    setToken(browserToken);
    setMobile(body.mobile ?? "");
    setSubmitted(body.submitted);
  }

  async function load(browserToken: string): Promise<void> {
    setPending(true);
    setError("");
    try {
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
      remember((await response.json()) as PublicIntake, browserToken);
    } catch {
      setError("The page could not reach the service. Stay on the same Wi-Fi and try again.");
    } finally {
      setPending(false);
    }
  }

  async function exchange(secret: string): Promise<void> {
    setPending(true);
    setError("");
    try {
      const response = await fetch(`${apiBaseUrl()}/intake-links/exchange`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret }),
        cache: "no-store",
      });
      window.history.replaceState(null, "", window.location.pathname);
      if (!response.ok) {
        setError("This intake link is no longer available.");
        return;
      }
      const body = (await response.json()) as { browserToken: string; intake: PublicIntake };
      window.sessionStorage.setItem(storageKey, body.browserToken);
      remember(body.intake, body.browserToken);
    } catch {
      setError("The page could not reach the service. Stay on the same Wi-Fi and try again.");
    } finally {
      setPending(false);
    }
  }

  function showDocument(next: Review, store: boolean): void {
    setReview(next);
    const read = (key: string) => next.suggestions.find((field) => field.fieldKey === key)?.value?.trim() ?? "";
    const fronts = next.slots.filter((slot) => slot.side === "FRONT");
    const front = fronts.find((slot) => slot.quality === "ACCEPTED") ?? fronts.find((slot) => slot.quality === "UNSUPPORTED" || slot.quality === "FAILED");
    if (!front) {
      return;
    }
    const countries = countryOptions();
    const given = read("given_names");
    const split = given ? splitGivenNames(given) : null;
    const firstName = split?.firstName || given;
    const middleName = split?.middleName ?? "";
    const lastName = read("surname");
    setFacts(documentFacts({
      documentType: front.documentType,
      firstName,
      middleName,
      lastName,
      documentNumber: read("document_number"),
      issuingCountry: read("issuing_country"),
      issuingState: read("issuing_state"),
      expiry: read("expiry"),
      countryName: (code) => countries.find((country) => country.code === code)?.name ?? code,
    }));
    if (!store || !token || submitted) {
      return;
    }
    void save(false, {
      firstName,
      middleName,
      lastName,
      dateOfBirth: read("date_of_birth"),
      documentType: front.documentType,
      issuingCountry: read("issuing_country"),
      expiry: read("expiry"),
      documentNumber: read("document_number"),
    });
  }

  async function save(submit: boolean, names: {
    firstName: string;
    middleName: string;
    lastName: string;
    dateOfBirth: string;
    documentType: string;
    issuingCountry: string;
    expiry: string;
    documentNumber: string;
  }): Promise<void> {
    setPending(true);
    setError("");
    const answers: Record<string, string> = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(names.dateOfBirth)) {
      answers.date_of_birth = names.dateOfBirth;
    }
    const documentType = ["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "OTHER"].includes(names.documentType)
      ? names.documentType
      : undefined;
    const issuingCountry = /^[A-Z]{2}$/.test(names.issuingCountry) ? names.issuingCountry : undefined;
    const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(names.expiry) ? names.expiry : undefined;
    const documentNumber = /^[A-Za-z0-9]{4,32}$/.test(names.documentNumber) ? names.documentNumber : undefined;
    let response: Response;
    try {
      response = await fetch(`${apiBaseUrl()}${submit ? "/intake-links/submission" : "/intake-links/session"}`, {
        method: submit ? "POST" : "PUT",
        headers: { "content-type": "application/json", "x-intake-token": token },
        body: JSON.stringify({
          firstName: names.firstName,
          middleName: names.middleName,
          lastName: names.lastName,
          mobile: mobile || null,
          answers,
          ...(submit ? { confirmNames: true, documentType, issuingCountry, expiryDate, documentNumber } : {}),
        }),
        cache: "no-store",
      });
    } catch {
      setPending(false);
      setError("The page could not reach the service. Stay on the same Wi-Fi and try again.");
      return;
    }
    setPending(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { field?: string } | null;
      setError(body?.field === "first_name" || body?.field === "last_name"
        ? "The name could not be read from the document."
        : "The intake could not be saved.");
      return;
    }
    const body = (await response.json()) as PublicIntake;
    setMobile(body.mobile || mobile);
    setSubmitted(body.submitted);
  }

  return (
    <main className="scan-page">
      <h1>Scan document</h1>
      {pending && !token ? <p role="status">Opening the intake.</p> : null}
      {token ? (
        <>
          <p className="scan-mobile">Mobile number</p>
          <p className="scan-mobile-value">{mobile || "Not on this intake"}</p>
          {submitted ? <p>Sent.</p> : (
            <DocumentCapture
              intakeToken={token}
              cameraOnly
              plain
              onReview={(next) => showDocument(next, false)}
              onUploaded={(next) => showDocument(next, true)}
            />
          )}
          {facts.length > 0 ? (
            <dl className="scan-facts">
              {facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {token && !submitted && facts.length > 0 ? (
            <button
              type="button"
              className={pending ? "is-pending" : undefined}
              disabled={pending}
              aria-busy={pending || undefined}
              onClick={() => {
                const read = (key: string) => review?.suggestions.find((field) => field.fieldKey === key)?.value?.trim() ?? "";
                const given = read("given_names");
                const split = given ? splitGivenNames(given) : null;
                const front = review?.slots.find((slot) => slot.side === "FRONT");
                void save(true, {
                  firstName: split?.firstName || given,
                  middleName: split?.middleName ?? "",
                  lastName: read("surname"),
                  dateOfBirth: read("date_of_birth"),
                  documentType: front?.documentType ?? "",
                  issuingCountry: read("issuing_country"),
                  expiry: read("expiry"),
                  documentNumber: read("document_number"),
                });
              }}
            >
              {pending ? "Sending..." : "Send"}
            </button>
          ) : null}
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}
