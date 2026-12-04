"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DocumentCapture } from "../../intake/document-capture";
import { apiRequest } from "../../lib/api";
import { useCountryCatalog } from "../../lib/country-catalog";
import { callingCodeOptions, composeE164 } from "../../lib/countries";
import { readCounterTransfer, writeCounterTransfer } from "../../lib/counter-transfer";
import { useSession } from "../../lib/session";
import { readMembershipId, subscribeMembership } from "../../lib/workspace";

type IntakeField = { fieldKey: string; label: string; effectiveRequirement: "required" | "optional" | "hidden" };
type IntakeDocument = { documentType: string; requirement: "REQUIRED" | "OPTIONAL" };
type IntakePreview = {
  available: boolean;
  outletName: string;
  outletCountry: string | null;
  formVersionId: string | null;
  title: string | null;
  fields: IntakeField[];
  documents: IntakeDocument[];
  message: string | null;
};
type StartedIntake = {
  id: string;
  formVersionId: string;
  fields: IntakeField[];
  documents: IntakeDocument[];
  answers: Record<string, string>;
};
type IntakeRow = {
  id: string;
  captureMode: string;
  operatorStatus: string;
  deliveryStatus: string | null;
  intakeRole: string;
  customerName: string | null;
  customerReference: string | null;
  updatedAt: string;
  remittanceId: string | null;
};
type Suggestion = { fieldKey: string; label: string; value: string };

const nameKeys = new Set(["first_name", "middle_name", "last_name"]);
const documentLabels: Record<string, string> = {
  PASSPORT: "Passport",
  NATIONAL_ID: "National ID",
  RESIDENCE_PERMIT: "Residence permit",
  OTHER: "Other document",
};
const statusLabels: Record<string, string> = {
  NOT_SENT: "Not sent",
  SENT: "Awaiting customer",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Submitted",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled",
  CORRECTION_REQUESTED: "Correction requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export default function DeskIntakePage() {
  const session = useSession();
  const router = useRouter();
  const countries = useCountryCatalog(session.token);
  const callingCodes = useMemo(() => callingCodeOptions(), []);
  const [slot, setSlot] = useState<"sender" | "receiver" | "">("");
  const [receiverPlace, setReceiverPlace] = useState<{ country: string; city: string } | null>(null);
  const [membershipId, setMembershipId] = useState("");
  const [method, setMethod] = useState<"manual" | "scan" | "whatsapp">("manual");
  const [preview, setPreview] = useState<IntakePreview | null>(null);
  const [intakeId, setIntakeId] = useState("");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [callingCode, setCallingCode] = useState("1");
  const [nationalNumber, setNationalNumber] = useState("");
  const [consent, setConsent] = useState(false);
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const fromTransfer = slot === "sender" || slot === "receiver";

  function headers(): Record<string, string> {
    return { "x-membership-id": readMembershipId() };
  }

  function countryName(code: string | null): string | null {
    if (!code) {
      return null;
    }
    return countries.find((option) => option.code === code)?.name ?? code;
  }

  function resetEntry(): void {
    setIntakeId("");
    setFirstName("");
    setMiddleName("");
    setLastName("");
    setAnswers({});
    setSuggestions([]);
    setError("");
    setNotice("");
    setMethod("manual");
  }

  function loadQueue(): void {
    if (!session.token || fromTransfer) {
      return;
    }
    void apiRequest<IntakeRow[]>("/customer-intakes", session.token, { headers: headers() }).then((result) => {
      if (result.ok) {
        setRows(result.data);
      }
    });
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("slot");
    if (requested === "sender" || requested === "receiver") {
      setSlot(requested);
      const country = (params.get("country") ?? "").toUpperCase();
      const city = params.get("city") ?? "";
      if (requested === "receiver" && /^[A-Z]{2}$/.test(country)) {
        setReceiverPlace({ country, city });
      }
      const stored = readCounterTransfer();
      writeCounterTransfer({ ...stored, pendingSlot: requested });
    }
    setMembershipId(readMembershipId());
    return subscribeMembership(() => {
      resetEntry();
      setPreview(null);
      setMembershipId(readMembershipId());
    });
  }, []);

  useEffect(() => {
    if (!session.token || !membershipId) {
      return;
    }
    let active = true;
    void apiRequest<IntakePreview>("/customer-intake-form", session.token, { headers: headers() }).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setPreview(null);
        setError(result.error === "no_approved_form"
          ? "No published sender form is available for this outlet. Ask a platform administrator to publish a default sender form."
          : "Unable to load the sender form.");
        return;
      }
      setPreview(result.data);
      setError("");
    });
    loadQueue();
    return () => {
      active = false;
    };
  }, [session.token, membershipId, slot]);

  async function ensureSession(capture: "device" | "whatsapp", phone?: string): Promise<StartedIntake | null> {
    if (intakeId && capture === "device") {
      return {
        id: intakeId,
        formVersionId: preview?.formVersionId ?? "",
        fields: preview?.fields ?? [],
        documents: preview?.documents ?? [],
        answers,
      };
    }
    const created = await apiRequest<StartedIntake>("/customer-intakes", session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        capture,
        whatsappE164: phone,
        consent: capture === "whatsapp" ? consent : undefined,
        ...(slot === "receiver" && receiverPlace
          ? { residenceCountry: receiverPlace.country, residenceRegion: receiverPlace.city || null }
          : {}),
      }),
    });
    if (!created.ok) {
      setError(created.error === "no_approved_form"
        ? "No published sender form is available for this outlet. Ask a platform administrator to publish a default sender form."
        : created.error === "consent_required"
          ? "Consent is required before a WhatsApp link can be sent."
          : "Unable to start registration.");
      return null;
    }
    setIntakeId(created.data.id);
    if (preview?.formVersionId && created.data.formVersionId !== preview.formVersionId) {
      setPreview((current) => current ? {
        ...current,
        formVersionId: created.data.formVersionId,
        fields: created.data.fields,
        documents: created.data.documents,
      } : current);
      setNotice("The published form changed. Review the fields and save again.");
      return null;
    }
    return created.data;
  }

  async function saveSender(): Promise<void> {
    setError("");
    setNotice("");
    if (!firstName.trim() || !lastName.trim()) {
      setError("First name and last name are required.");
      return;
    }
    setPending(true);
    const started = await ensureSession("device");
    if (!started) {
      setPending(false);
      return;
    }
    const body = {
      firstName: firstName.trim(),
      middleName: middleName.trim() || null,
      lastName: lastName.trim(),
      mobile: answers.mobile ?? null,
      answers,
      confirmNames: true,
    };
    const saved = await apiRequest(`/customer-intakes/${started.id}`, session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!saved.ok) {
      setPending(false);
      setError("The entered details could not be saved.");
      return;
    }
    const submitted = await apiRequest<{ customerId?: string }>(`/customer-intakes/${started.id}/submission`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!submitted.ok) {
      setPending(false);
      if (submitted.error === "document_required") {
        const required = (preview?.documents ?? []).filter((document) => document.requirement === "REQUIRED");
        const names = required.map((document) => documentLabels[document.documentType] ?? document.documentType);
        setNotice(
          names.length > 0
            ? `Progress is saved. Outstanding evidence: ${names.join(", ")}. The customer is not verified and cannot send until this is captured.`
            : "Progress is saved. Outstanding evidence is still required. The customer is not verified and cannot send until it is captured.",
        );
        return;
      }
      setError(submitted.error === "field_required" ? "A required field is still empty." : "The entered details could not be saved.");
      return;
    }
    const approved = await apiRequest<{ customerId: string }>(`/customer-intakes/${started.id}/approval`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({}),
    });
    setPending(false);
    if (!approved.ok) {
      if (approved.error === "possible_match") {
        setNotice("These details match an existing customer. Confirm that match before continuing. Nothing was merged.");
        return;
      }
      setNotice("Progress is saved. The customer is not ready to send until the remaining checks are complete.");
      return;
    }
    if (fromTransfer) {
      writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: slot, pendingIntakeId: started.id });
      router.push("/desk/transfers/new");
      return;
    }
    setNotice("Sender saved.");
    resetEntry();
    loadQueue();
  }

  async function sendLink(): Promise<void> {
    setError("");
    setNotice("");
    const phone = composeE164(callingCode, nationalNumber);
    if (!phone) {
      setError("Enter a WhatsApp number for the selected calling code.");
      return;
    }
    if (!consent) {
      setError("Consent is required before a WhatsApp link can be sent.");
      return;
    }
    setPending(true);
    const started = await ensureSession("whatsapp", phone);
    if (!started) {
      setPending(false);
      return;
    }
    const sent = await apiRequest<{ deliveryStatus: string }>(`/customer-intakes/${started.id}/whatsapp-link`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!sent.ok) {
      setError("The WhatsApp link could not be sent. Manual entry is still available.");
      return;
    }
    setNotice(sent.data.deliveryStatus === "SENT" ? "WhatsApp accepted the link." : `WhatsApp delivery is ${sent.data.deliveryStatus}.`);
    if (fromTransfer) {
      writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: slot, pendingIntakeId: started.id });
    }
    loadQueue();
  }

  function applySuggestion(suggestion: Suggestion): void {
    if (suggestion.fieldKey === "first_name") {
      setFirstName(suggestion.value);
    } else if (suggestion.fieldKey === "middle_name") {
      setMiddleName(suggestion.value);
    } else if (suggestion.fieldKey === "last_name") {
      setLastName(suggestion.value);
    } else {
      setAnswers((current) => ({ ...current, [suggestion.fieldKey]: suggestion.value }));
    }
    setSuggestions((current) => current.filter((item) => item.fieldKey !== suggestion.fieldKey));
  }

  const outletLabel = preview
    ? [preview.outletName, countryName(preview.outletCountry)].filter((part) => part && part.length > 0).join(" · ")
    : "";
  const title = slot === "receiver" ? "Register receiver" : "Register sender";
  const extraFields = (preview?.fields ?? []).filter((field) => field.effectiveRequirement !== "hidden" && !nameKeys.has(field.fieldKey));
  const requiredEvidence = (preview?.documents ?? []).filter((document) => document.requirement === "REQUIRED");

  return (
    <section>
      <p className="eyebrow">Desk</p>
      <h1>{title}</h1>
      {outletLabel ? <p>{outletLabel}</p> : null}
      {slot === "receiver" && receiverPlace ? (
        <p>{countryName(receiverPlace.country)}{receiverPlace.city ? ` · ${receiverPlace.city}` : ""}</p>
      ) : null}
      {fromTransfer ? <p><Link href="/desk/transfers/new">Back to transfer</Link></p> : null}
      {preview && !preview.available ? <p className="error">{preview.message}</p> : null}
      {preview?.available ? (
        <>
          <div className="choice-row">
            <button type="button" aria-pressed={method === "manual"} onClick={() => setMethod("manual")}>Enter manually</button>
            <button type="button" className="secondary" aria-pressed={method === "scan"} onClick={() => setMethod("scan")}>Scan document</button>
            <button type="button" className="secondary" aria-pressed={method === "whatsapp"} onClick={() => setMethod("whatsapp")}>Send WhatsApp link</button>
          </div>
          {method === "scan" && intakeId ? (
            <DocumentCapture
              operatorToken={session.token}
              membershipId={readMembershipId()}
              intakeId={intakeId || undefined}
              onReview={(review) => {
                const labels = new Map((preview.fields ?? []).map((field) => [field.fieldKey, field.label]));
                setSuggestions(review.suggestions.flatMap((suggestion) => {
                  if (!suggestion.value) {
                    return [];
                  }
                  return [{
                    fieldKey: suggestion.fieldKey,
                    label: labels.get(suggestion.fieldKey) ?? suggestion.fieldKey,
                    value: suggestion.value,
                  }];
                }));
                if (!intakeId) {
                  void ensureSession("device");
                }
              }}
            />
          ) : null}
          {method === "scan" && !intakeId ? (
            <button type="button" onClick={() => void ensureSession("device")}>Prepare scan</button>
          ) : null}
          {suggestions.length > 0 ? (
            <div>
              <p>Scanned suggestions are not applied until you confirm them.</p>
              {suggestions.map((suggestion) => (
                <p key={suggestion.fieldKey}>
                  {suggestion.label}: {suggestion.value}{" "}
                  <button type="button" onClick={() => applySuggestion(suggestion)}>Use this value</button>
                </p>
              ))}
            </div>
          ) : null}
          {method !== "whatsapp" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void saveSender();
              }}
            >
              <label>
                First name *
                <input value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="given-name" />
              </label>
              <label>
                Middle name (optional)
                <input value={middleName} onChange={(event) => setMiddleName(event.target.value)} autoComplete="additional-name" />
              </label>
              <label>
                Last name *
                <input value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="family-name" />
              </label>
              {extraFields.map((field) => (
                <label key={field.fieldKey}>
                  {field.label}{field.effectiveRequirement === "required" ? " *" : ""}
                  <input
                    value={answers[field.fieldKey] ?? ""}
                    onChange={(event) => setAnswers({ ...answers, [field.fieldKey]: event.target.value })}
                  />
                </label>
              ))}
              {requiredEvidence.length > 0 ? (
                <p>
                  Outstanding evidence: {requiredEvidence.map((document) => documentLabels[document.documentType] ?? document.documentType).join(", ")}.
                  You can save progress. The customer is not verified until this evidence is captured.
                </p>
              ) : null}
              <div className="actions">
                <Link href={fromTransfer ? "/desk/transfers/new" : "/desk"}>Cancel</Link>
                <button type="submit" disabled={pending}>{slot === "receiver" ? "Save receiver & continue" : "Save sender & continue"}</button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendLink();
              }}
            >
              <label>
                Calling code
                <select value={callingCode} onChange={(event) => setCallingCode(event.target.value)}>
                  {callingCodes.map((option) => (
                    <option key={option.code} value={option.callingCode}>{option.name} +{option.callingCode}</option>
                  ))}
                </select>
              </label>
              <label>
                WhatsApp number
                <input value={nationalNumber} onChange={(event) => setNationalNumber(event.target.value)} inputMode="tel" />
              </label>
              <label className="inline">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                The customer agreed to receive a WhatsApp message
              </label>
              <button type="submit" disabled={pending}>Send a WhatsApp link</button>
            </form>
          )}
        </>
      ) : null}
      {notice ? <p>{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {fromTransfer ? null : (
        <>
          <h2>My intakes</h2>
          {rows.length === 0 ? <p>No intakes started yet.</p> : (
            <ul className="plain">
              {rows.map((row) => (
                <li key={row.id} className="queue-row">
                  <span>Customer</span>
                  <span>{row.customerName ?? row.customerReference ?? "—"}</span>
                  <span>Status</span>
                  <span>{statusLabels[row.operatorStatus] ?? row.operatorStatus}</span>
                  <span>Method</span>
                  <span>{row.captureMode === "WHATSAPP" ? "WhatsApp" : "Manual"}</span>
                  <span>Updated</span>
                  <span>{new Date(row.updatedAt).toLocaleString()}</span>
                  <span>Next action</span>
                  <span>
                    {row.operatorStatus === "SUBMITTED" || row.operatorStatus === "CORRECTION_REQUESTED" ? (
                      <Link href={`/desk/intake/${row.id}`}>Review</Link>
                    ) : row.captureMode === "WHATSAPP" && row.operatorStatus !== "APPROVED" ? (
                      <span>Awaiting customer</span>
                    ) : row.remittanceId ? (
                      <Link href="/desk/transfers/new">Back to transfer</Link>
                    ) : (
                      "—"
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
