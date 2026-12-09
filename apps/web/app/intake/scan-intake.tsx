"use client";

import { useEffect, useRef, useState } from "react";
import {
  documentFieldKeys,
  emptyCustomerProfile,
  givenNameSaveAllowed,
  readingSources,
  reopenGivenName,
  retainConfirmedGivenName,
  suggestProfile,
  type DocumentKind,
  type DocumentReading,
  type ReadingSource,
} from "@remit/contracts";
import { apiBaseUrl } from "../lib/api";
import { countryOptions } from "../lib/countries";
import { DocumentCapture } from "./document-capture";
import { GivenNameField } from "./given-name-field";

type Suggestion = { fieldKey: string; value: string | null; confidence: string; source?: string; nameReview?: boolean };
type Slot = { documentType: string; side: "FRONT" | "BACK"; quality: string };
type Review = { slots: Slot[]; suggestions: Suggestion[]; needsOperatorReview?: boolean };

type Draft = {
  firstName: string;
  middleName: string;
  lastName: string;
  documentNumber: string;
  issuingCountry: string;
  expiry: string;
  dateOfBirth: string;
  documentType: string;
  needsReview: boolean;
  nameReview: boolean;
  nameConfirmed: boolean;
  suggestedFirstName: string;
};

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
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const started = useRef(false);
  const nameEdited = useRef(false);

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
    const saved = reopenGivenName(body.firstName, null);
    if (!saved) {
      return;
    }
    nameEdited.current = true;
    setDraft((current) => ({
      firstName: saved,
      middleName: body.middleName ?? current?.middleName ?? "",
      lastName: body.lastName ?? current?.lastName ?? "",
      documentNumber: current?.documentNumber ?? "",
      issuingCountry: current?.issuingCountry ?? "",
      expiry: current?.expiry ?? "",
      dateOfBirth: current?.dateOfBirth ?? "",
      documentType: current?.documentType ?? "",
      needsReview: current?.needsReview ?? false,
      nameReview: false,
      nameConfirmed: true,
      suggestedFirstName: current?.suggestedFirstName ?? saved,
    }));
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

  function showDocument(next: Review): void {
    const fronts = next.slots.filter((slot) => slot.side === "FRONT");
    const front = fronts.find((slot) => slot.quality === "ACCEPTED")
      ?? fronts.find((slot) => slot.quality === "UNSUPPORTED" || slot.quality === "FAILED");
    if (!front) {
      return;
    }
    const reading = readingFrom(next, front.documentType);
    if (reading.status !== "extracted") {
      setError("The document could not be read. Take the picture again.");
      return;
    }
    const suggestion = suggestProfile(reading, emptyCustomerProfile());
    const given = next.suggestions.find((item) => item.fieldKey === "given_names");
    const incoming = given?.value ?? suggestion.profile.givenName;
    setError("");
    setDraft((current) => {
      const locked = nameEdited.current || current?.nameConfirmed === true;
      return {
        firstName: retainConfirmedGivenName({
          current: current?.firstName ?? "",
          edited: locked,
          incoming,
        }),
        middleName: locked && current ? current.middleName : suggestion.profile.middleName ?? "",
        lastName: locked && current ? current.lastName : suggestion.profile.familyName ?? "",
        documentNumber: suggestion.document.documentNumber ?? current?.documentNumber ?? "",
        issuingCountry: suggestion.document.issuingCountry ?? current?.issuingCountry ?? "",
        expiry: suggestion.document.expiry ?? current?.expiry ?? "",
        dateOfBirth: suggestion.profile.dateOfBirth ?? current?.dateOfBirth ?? "",
        documentType: front.documentType,
        needsReview: suggestion.needsReview || next.needsOperatorReview === true,
        nameReview: locked ? false : given?.nameReview === true,
        nameConfirmed: current?.nameConfirmed ?? false,
        suggestedFirstName: locked ? current?.suggestedFirstName ?? incoming ?? "" : incoming ?? "",
      };
    });
  }

  function sendDraft(): void {
    if (!draft) {
      return;
    }
    if (!givenNameSaveAllowed({ firstName: draft.firstName, needsReview: draft.nameReview, confirmed: draft.nameConfirmed }) || !draft.lastName.trim()) {
      setError(draft.nameReview && !draft.nameConfirmed
        ? "Confirm the first name or correct it before saving."
        : "Enter the first and last name before sending.");
      return;
    }
    void save(true, draft);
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
    nameConfirmed: boolean;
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
          middleName: names.middleName.trim() || null,
          lastName: names.lastName,
          mobile: mobile || null,
          answers,
          ...(submit ? {
            confirmNames: true,
            givenNameConfirmed: names.nameConfirmed,
            documentType,
            issuingCountry,
            expiryDate,
            documentNumber,
          } : {}),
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
      const failed = await response.json().catch(() => null) as { field?: string; error?: string } | null;
      setError(failed?.error === "given_name_review_required"
        ? "Confirm the first name or correct it before saving."
        : failed?.field === "first_name" || failed?.field === "last_name"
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
          {submitted ? <p>Sent.{draft?.firstName ? ` ${draft.firstName}` : ""}</p> : (
            <DocumentCapture
              intakeToken={token}
              cameraOnly
              plain
              onReview={(next) => showDocument(next)}
              onUploaded={(next) => showDocument(next)}
              onCapturePreview={(preview) => {
                if (preview.documentType === "PASSPORT" && preview.side === "FRONT") {
                  setCropUrl(preview.url);
                }
              }}
            />
          )}
          {draft ? (
            <form
              className="scan-fields"
              onSubmit={(event) => {
                event.preventDefault();
                sendDraft();
              }}
            >
              <p>Check these suggestions. They are saved only when you send them.</p>
              {draft.needsReview ? <p>This reading needs a check before it is saved. Enter the document number from the document.</p> : null}
              <GivenNameField
                value={draft.firstName}
                suggested={draft.suggestedFirstName}
                needsReview={draft.nameReview}
                confirmed={draft.nameConfirmed}
                cropUrl={cropUrl}
                allowCrop={draft.documentType === "PASSPORT" && Boolean(cropUrl)}
                onValue={(value, confirmed) => {
                  nameEdited.current = true;
                  setDraft({ ...draft, firstName: value, nameConfirmed: confirmed });
                }}
                onConfirm={(confirmed) => setDraft({ ...draft, nameConfirmed: confirmed })}
              />
              <label>
                Middle name
                <input value={draft.middleName} onChange={(event) => setDraft({ ...draft, middleName: event.target.value })} />
              </label>
              <label>
                Last name
                <input value={draft.lastName} onChange={(event) => setDraft({ ...draft, lastName: event.target.value })} />
              </label>
              <label>
                Document number
                <input value={draft.documentNumber} onChange={(event) => setDraft({ ...draft, documentNumber: event.target.value.replace(/[\s-]/g, "").slice(0, 32) })} />
              </label>
              <label>
                Issuing country
                <select value={draft.issuingCountry} onChange={(event) => setDraft({ ...draft, issuingCountry: event.target.value })}>
                  <option value="">Choose</option>
                  {countryOptions().map((country) => (
                    <option key={country.code} value={country.code}>{country.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Expiry date
                <input type="date" value={draft.expiry} onChange={(event) => setDraft({ ...draft, expiry: event.target.value })} />
              </label>
              <label>
                Date of birth
                <input type="date" value={draft.dateOfBirth} onChange={(event) => setDraft({ ...draft, dateOfBirth: event.target.value })} />
              </label>
              {submitted ? null : (
                <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined}>
                  {pending ? "Sending..." : "Send"}
                </button>
              )}
            </form>
          ) : null}
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}

const documentKinds = new Set<DocumentKind>(["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "DRIVING_LICENCE", "OTHER"]);

function readingFrom(review: Review, documentType: string): DocumentReading {
  const kind: DocumentKind = documentKinds.has(documentType as DocumentKind) ? documentType as DocumentKind : "OTHER";
  const failed = review.slots.every((slot) => slot.quality !== "ACCEPTED");
  return {
    documentType: kind,
    status: failed ? "failed" : "extracted",
    fields: review.suggestions.flatMap((item) => {
      const key = documentFieldKeys.find((candidate) => candidate === item.fieldKey);
      const source = readingSource(item.source);
      if (!key || !source) {
        return [];
      }
      return [{ key, value: item.value, source }];
    }),
  };
}

function readingSource(value: string | undefined): ReadingSource | null {
  if (value && (readingSources as readonly string[]).includes(value)) {
    return value as ReadingSource;
  }
  return value === "ocr" ? "printed_text" : null;
}
