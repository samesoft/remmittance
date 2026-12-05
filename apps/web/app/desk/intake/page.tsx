"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DocumentCapture } from "../../intake/document-capture";
import { apiRequest } from "../../lib/api";
import { useCityCatalog } from "../../lib/city-catalog";
import { useCountryCatalog } from "../../lib/country-catalog";
import { callingCountries, digitPlaceholder, maskNationalDigits, mobileEntry } from "@remit/contracts";
import { composeE164 } from "../../lib/countries";
import { readCounterTransfer, writeCounterTransfer } from "../../lib/counter-transfer";
import { useSession } from "../../lib/session";
import { readMembershipId, subscribeMembership } from "../../lib/workspace";
import { entryPreview } from "../../ui/preview-principals";

type IntakeField = {
  fieldKey: string;
  label: string;
  effectiveRequirement: "required" | "optional" | "hidden";
  requirement?: "REQUIRED" | "OPTIONAL" | "HIDDEN" | "CONDITIONAL";
  conditionField?: string | null;
  conditionEquals?: string | null;
};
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

const employmentOptions = [
  ["employed", "Employed"],
  ["unemployed", "Unemployed"],
  ["self_employed", "Self-employed"],
  ["student", "Student"],
  ["retired", "Retired"],
  ["other", "Other"],
] as const;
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
  const callingCodes = useMemo(() => {
    const allowed = new Set(countries.map((country) => country.code));
    return callingCountries().filter((country) => allowed.has(country.code));
  }, [countries]);
  const [slot, setSlot] = useState<"sender" | "receiver" | "">("");
  const [slotReady, setSlotReady] = useState(false);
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
  const [phoneCountry, setPhoneCountry] = useState("");
  const [phoneChosen, setPhoneChosen] = useState(false);
  const [preferredCalling, setPreferredCalling] = useState("");
  const [nationalNumber, setNationalNumber] = useState("");
  const [mobileDigits, setMobileDigits] = useState("");
  const [residenceCountry, setResidenceCountry] = useState("");
  const [countryChosen, setCountryChosen] = useState(false);
  const [receiverCity, setReceiverCity] = useState("");
  const [cityChosen, setCityChosen] = useState(false);
  const receiverCityCatalog = useCityCatalog(session.token, slot === "receiver" ? residenceCountry : "");
  const receiverCities = receiverCityCatalog.cities;
  const [consent, setConsent] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const [copyNote, setCopyNote] = useState("");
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
    setManualLink("");
    setCopyNote("");
    setMobileDigits("");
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
    const mobile = params.get("mobile") ?? "";
    if (/^\+[1-9]\d{1,14}$/.test(mobile)) {
      setAnswers((current) => ({ ...current, mobile }));
    }
    const digits = params.get("digits") ?? "";
    if (/^\d{4,15}$/.test(digits)) {
      setNationalNumber(digits);
      setMobileDigits(digits);
    }
    const calling = params.get("calling") ?? "";
    if (/^\d{1,4}$/.test(calling)) {
      setPreferredCalling(calling);
    }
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
    setSlotReady(true);
    return subscribeMembership(() => {
      resetEntry();
      setPreview(null);
      setMembershipId(readMembershipId());
    });
  }, []);

  useEffect(() => {
    const stored = answers.mobile ?? "";
    const entry = mobileEntry(preview?.outletCountry ?? "");
    if (!entry || !stored.startsWith(`+${entry.callingCode}`)) {
      return;
    }
    setMobileDigits(stored.slice(entry.callingCode.length + 1));
  }, [answers.mobile, preview?.outletCountry]);

  useEffect(() => {
    if (entryPreview) {
      setPreview(previewSenderForm);
      setError("");
      return;
    }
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

  useEffect(() => {
    if (countryChosen) {
      return;
    }
    const next = slot === "receiver" && receiverPlace ? receiverPlace.country : (preview?.outletCountry ?? "");
    if (/^[A-Z]{2}$/.test(next) && next !== residenceCountry) {
      setResidenceCountry(next);
    }
  }, [countryChosen, preview?.outletCountry, receiverPlace, residenceCountry, slot]);

  useEffect(() => {
    if (slot !== "receiver" || cityChosen) {
      return;
    }
    const named = receiverPlace?.city ?? "";
    if (named && receiverCities.some((city) => city.name === named)) {
      setReceiverCity(named);
    }
  }, [cityChosen, receiverCities, receiverPlace, slot]);

  async function ensureSession(capture: "device" | "whatsapp", phone?: string): Promise<StartedIntake | null> {
    if (!/^[A-Z]{2}$/.test(residenceCountry)) {
      setError("Country is required.");
      return null;
    }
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
        residenceCountry,
        intakeRole: slot === "receiver" ? "RECEIVER" : "SENDER",
        ...(slot === "receiver" && receiverPlace
          ? { residenceRegion: receiverPlace.city || null }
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
    if (!/^[A-Z]{2}$/.test(residenceCountry)) {
      setError("Country is required.");
      return;
    }
    if (slot === "receiver" && (!receiverCityCatalog.ready || !receiverCities.some((city) => city.name === receiverCity))) {
      setError(receiverCityCatalog.ready && receiverCities.length === 0 ? "No city is listed for this country." : "City is required.");
      return;
    }
    if (!firstName.trim() || !lastName.trim()) {
      setError("First name and last name are required.");
      return;
    }
    const outletCountry = preview?.outletCountry ?? "";
    const phoneEntry = mobileEntry(outletCountry);
    const phone = phoneEntry ? composeE164(phoneEntry.callingCode, mobileDigits) : null;
    if (mobileDigits && !phone) {
      setError("Enter the mobile number after the country code.");
      return;
    }
    setPending(true);
    const started = await ensureSession("device");
    if (!started) {
      setPending(false);
      return;
    }
    const nextAnswers = { ...answers };
    delete nextAnswers.mobile;
    const address = nextAnswers.residential_address?.trim() ?? "";
    if (address && !address.startsWith("{")) {
      nextAnswers.residential_address = JSON.stringify({
        line1: address.slice(0, 200),
        line2: null,
        locality: null,
        postalCode: null,
      });
    }
    const body = {
      firstName: firstName.trim(),
      middleName: middleName.trim() || null,
      lastName: lastName.trim(),
      mobile: phone,
      residenceCountry,
      ...(slot === "receiver" ? { residenceRegion: receiverCity } : {}),
      answers: nextAnswers,
      confirmNames: true,
    };
    const saved = await apiRequest(`/customer-intakes/${started.id}`, session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!saved.ok) {
      setPending(false);
      setError(saveFailure(saved));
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
      setError(submitted.error === "field_required" ? requiredFieldMessage(submitted.field) : saveFailure(submitted));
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
      if (approved.field === "residenceCountry") {
        setError("Country is required.");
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

  useEffect(() => {
    if (phoneChosen && callingCodes.some((country) => country.code === phoneCountry)) {
      return;
    }
    const outlet = preview?.outletCountry ?? "";
    const matchingCalling = preferredCalling
      ? callingCodes.filter((country) => country.callingCode === preferredCalling)
      : [];
    const fromCalling = matchingCalling.find((country) => country.code === outlet) ?? matchingCalling[0];
    const fromOutlet = callingCodes.find((country) => country.code === outlet);
    const next = fromCalling?.code ?? fromOutlet?.code ?? callingCodes[0]?.code ?? "";
    if (next && next !== phoneCountry) {
      setPhoneCountry(next);
    }
  }, [callingCodes, phoneChosen, phoneCountry, preferredCalling, preview?.outletCountry]);

  function selectedCallingCode(): string {
    return callingCodes.find((country) => country.code === phoneCountry)?.callingCode ?? "";
  }

  function readyPhone(): string | null {
    const phone = composeE164(selectedCallingCode(), nationalNumber);
    if (!phone) {
      setError("Enter a WhatsApp number for the selected calling code.");
      return null;
    }
    if (!consent) {
      setError("Consent is required before a WhatsApp link can be created.");
      return null;
    }
    return phone;
  }

  async function sendLink(): Promise<void> {
    setError("");
    setNotice("");
    const phone = readyPhone();
    if (!phone) {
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
      setError("The WhatsApp link could not be sent. Create a link and copy it to send the message yourself.");
      return;
    }
    setNotice(sent.data.deliveryStatus === "SENT"
      ? "WhatsApp accepted the link."
      : "WhatsApp delivery failed. Create a link and copy it to send the message yourself.");
    if (fromTransfer) {
      writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: slot, pendingIntakeId: started.id });
    }
    loadQueue();
  }

  async function createManualLink(): Promise<void> {
    setError("");
    setNotice("");
    setCopyNote("");
    const phone = readyPhone();
    if (!phone) {
      return;
    }
    if (entryPreview) {
      setManualLink("https://remit.samesoftware.app/intake/open#preview");
      setNotice("This preview does not create a live link. Copy still shows where the link appears.");
      return;
    }
    setPending(true);
    const started = await ensureSession("whatsapp", phone);
    if (!started) {
      setPending(false);
      return;
    }
    const created = await apiRequest<{ link: string }>(`/customer-intakes/${started.id}/manual-link`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!created.ok || !created.data.link) {
      setError("The link could not be created.");
      return;
    }
    setManualLink(created.data.link);
    setNotice("Link created. Copy it and send it to this WhatsApp number.");
    loadQueue();
  }

  function copyManualLink(): void {
    if (!manualLink) {
      return;
    }
    const field = document.getElementById("registration-link");
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    if (copied) {
      setCopyNote("Copied.");
      return;
    }
    const write = navigator.clipboard?.writeText(manualLink);
    if (!write) {
      setCopyNote("Select the link and copy it.");
      return;
    }
    void write.then(
      () => setCopyNote("Copied."),
      () => setCopyNote("Select the link and copy it."),
    );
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
  const requiredEvidence = (preview?.documents ?? []).filter((document) => document.requirement === "REQUIRED");
  const listedFields = registrationFields(preview?.fields ?? []).filter((field) => fieldShown(field, answers));
  const searchedMobile = /^\+[1-9]\d{1,14}$/.test(answers.mobile ?? "") ? answers.mobile ?? "" : "";
  const formFields = searchedMobile && !listedFields.some((field) => field.fieldKey === "mobile")
    ? [{ fieldKey: "mobile", label: "Mobile number", effectiveRequirement: "optional" as const, requirement: "OPTIONAL" as const }, ...listedFields]
    : listedFields;

  return (
    <section className="intake-page">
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
          <label className="intake-country">
            Country · Required
            <select
              required
              value={residenceCountry}
              onChange={(event) => {
                setCountryChosen(true);
                setResidenceCountry(event.target.value);
                setCityChosen(false);
                setReceiverCity("");
              }}
            >
              <option value="">Choose</option>
              {countries.map((item) => (
                <option key={item.code} value={item.code}>{item.name}</option>
              ))}
            </select>
          </label>
          {slot === "receiver" ? (
            <label className="intake-country">
              City · Required
              <select
                required
                value={receiverCity}
                onChange={(event) => {
                  setCityChosen(true);
                  setReceiverCity(event.target.value);
                }}
              >
                <option value="">Choose</option>
                {receiverCities.map((city) => (
                  <option key={city.id} value={city.name}>{city.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {slot === "receiver" && receiverCityCatalog.ready && receiverCities.length === 0 ? (
            <p className="error">No city is listed for this country.</p>
          ) : null}
          {slotReady && slot !== "receiver" ? (
            <div className="choice-row">
              <button type="button" aria-pressed={method === "manual"} onClick={() => setMethod("manual")}>Enter manually</button>
              <button type="button" className="secondary" aria-pressed={method === "scan"} onClick={() => setMethod("scan")}>Scan document</button>
              <button type="button" className="secondary" aria-pressed={method === "whatsapp"} onClick={() => setMethod("whatsapp")}>Send WhatsApp link</button>
            </div>
          ) : null}
          {slot !== "receiver" && method === "scan" && intakeId ? (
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
          {slot !== "receiver" && method === "scan" && !intakeId ? (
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
          {slot === "receiver" || method !== "whatsapp" ? (
            <form
              className="intake-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveSender();
              }}
            >
              <p className="intake-span">Required fields are labeled Required. Date of birth can be left empty.</p>
              {formFields.map((field) => (
                <IntakeControl
                  key={field.fieldKey}
                  field={field.fieldKey === "date_of_birth" ? { ...field, requirement: "OPTIONAL", effectiveRequirement: "optional" } : field}
                  country={preview?.outletCountry ?? ""}
                  countries={countries}
                  mobileDigits={mobileDigits}
                  onMobileDigits={setMobileDigits}
                  firstName={firstName}
                  middleName={middleName}
                  lastName={lastName}
                  value={answers[field.fieldKey] ?? ""}
                  onName={(key, next) => {
                    if (key === "first_name") {
                      setFirstName(next);
                    } else if (key === "middle_name") {
                      setMiddleName(next);
                    } else {
                      setLastName(next);
                    }
                  }}
                  onAnswer={(next) => setAnswers({ ...answers, [field.fieldKey]: next })}
                />
              ))}
              {slot !== "receiver" && requiredEvidence.length > 0 ? (
                <p className="intake-span">
                  Outstanding evidence: {requiredEvidence.map((document) => documentLabels[document.documentType] ?? document.documentType).join(", ")}.
                  You can save progress. The customer is not verified until this evidence is captured.
                </p>
              ) : null}
              <div className="actions intake-span">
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
                <select
                  value={phoneCountry}
                  onChange={(event) => {
                    setPhoneChosen(true);
                    setPhoneCountry(event.target.value);
                    setManualLink("");
                    setCopyNote("");
                  }}
                >
                  {callingCodes.length === 0 ? <option value="">No countries yet</option> : null}
                  {callingCodes.map((option) => (
                    <option key={option.code} value={option.code}>{option.name} +{option.callingCode}</option>
                  ))}
                </select>
              </label>
              <label>
                WhatsApp number
                <input
                  value={nationalNumber}
                  onChange={(event) => {
                    setNationalNumber(event.target.value);
                    setManualLink("");
                    setCopyNote("");
                  }}
                  inputMode="tel"
                />
              </label>
              <label className="inline">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                The customer agreed to receive a WhatsApp message
              </label>
              <button type="submit" disabled={pending || callingCodes.length === 0}>Send a WhatsApp link</button>
              <button type="button" disabled={pending || callingCodes.length === 0} onClick={() => void createManualLink()}>Create link</button>
              {manualLink ? (
                <label>
                  Registration link
                  <input id="registration-link" readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />
                </label>
              ) : null}
              <button type="button" disabled={!manualLink} onClick={copyManualLink}>Copy</button>
              {copyNote ? <p>{copyNote}</p> : null}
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

const previewSenderForm: IntakePreview = {
  available: true,
  outletName: "Karamel Mall",
  outletCountry: "US",
  formVersionId: "preview-sender",
  title: "Register sender",
  message: null,
  documents: [],
  fields: [
    { fieldKey: "first_name", label: "First name", effectiveRequirement: "required", requirement: "REQUIRED" },
    { fieldKey: "middle_name", label: "Middle name", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "last_name", label: "Last name", effectiveRequirement: "required", requirement: "REQUIRED" },
    { fieldKey: "date_of_birth", label: "Date of birth", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "residential_address", label: "Residential address", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "nationality", label: "Nationality", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "occupation", label: "Occupation", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "mobile", label: "Mobile number", effectiveRequirement: "optional", requirement: "OPTIONAL" },
    { fieldKey: "employment_status", label: "Employment status", effectiveRequirement: "required", requirement: "REQUIRED" },
    {
      fieldKey: "employer_name",
      label: "Place of work",
      effectiveRequirement: "hidden",
      requirement: "CONDITIONAL",
      conditionField: "employment_status",
      conditionEquals: "employed",
    },
  ],
};

const fallbackNames: IntakeField[] = [
  { fieldKey: "first_name", label: "First name", effectiveRequirement: "required", requirement: "REQUIRED" },
  { fieldKey: "middle_name", label: "Middle name", effectiveRequirement: "optional", requirement: "OPTIONAL" },
  { fieldKey: "last_name", label: "Last name", effectiveRequirement: "required", requirement: "REQUIRED" },
];

function registrationFields(fields: IntakeField[]): IntakeField[] {
  const present = new Set(fields.map((field) => field.fieldKey));
  return [...fallbackNames.filter((field) => !present.has(field.fieldKey)), ...fields];
}

function fieldShown(field: IntakeField, answers: Record<string, string>): boolean {
  if (field.requirement === "HIDDEN") {
    return false;
  }
  if (field.requirement === "CONDITIONAL") {
    return answers[field.conditionField ?? ""] === field.conditionEquals;
  }
  if (field.requirement) {
    return true;
  }
  return field.effectiveRequirement !== "hidden";
}

function fieldRequired(field: IntakeField): boolean {
  return field.requirement === "REQUIRED" || field.requirement === "CONDITIONAL" || field.effectiveRequirement === "required";
}

function IntakeControl({
  field,
  country,
  countries,
  mobileDigits,
  onMobileDigits,
  firstName,
  middleName,
  lastName,
  value,
  onName,
  onAnswer,
}: {
  field: IntakeField;
  country: string;
  countries: Array<{ code: string; name: string }>;
  mobileDigits: string;
  onMobileDigits: (digits: string) => void;
  firstName: string;
  middleName: string;
  lastName: string;
  value: string;
  onName: (key: "first_name" | "middle_name" | "last_name", value: string) => void;
  onAnswer: (value: string) => void;
}) {
  const mark = field.fieldKey === "date_of_birth" && !fieldRequired(field)
    ? " · Optional"
    : fieldRequired(field)
      ? " · Required"
      : "";
  const phone = field.fieldKey === "mobile" ? mobileEntry(country) : null;
  if (field.fieldKey === "mobile") {
    return (
      <label>
        {field.label}{mark}
        {phone ? (
          <span className="send-phone">
            <input className="send-calling-code" value={`+${phone.callingCode}`} readOnly tabIndex={-1} aria-label="Calling code" />
            <input
              value={maskNationalDigits(mobileDigits, phone.groups)}
              placeholder={digitPlaceholder(phone.groups)}
              inputMode="numeric"
              autoComplete="tel-national"
              aria-label="Mobile number"
              onChange={(event) => onMobileDigits(event.target.value.replace(/\D/g, "").slice(0, phone.digitCount))}
            />
          </span>
        ) : (
          <input disabled value="" placeholder="Country is not set" aria-label="Mobile number" />
        )}
      </label>
    );
  }
  if (field.fieldKey === "nationality") {
    return (
      <label>
        {field.label}{mark}
        <select value={value} onChange={(event) => onAnswer(event.target.value)}>
          <option value="">Choose</option>
          {countries.map((item) => (
            <option key={item.code} value={item.code}>{item.name}</option>
          ))}
        </select>
      </label>
    );
  }
  if (field.fieldKey === "first_name" || field.fieldKey === "middle_name" || field.fieldKey === "last_name") {
    const current = field.fieldKey === "first_name" ? firstName : field.fieldKey === "middle_name" ? middleName : lastName;
    return (
      <label>
        {field.label}{mark}
        <input
          value={current}
          autoComplete={field.fieldKey === "first_name" ? "given-name" : field.fieldKey === "last_name" ? "family-name" : "additional-name"}
          onChange={(event) => onName(field.fieldKey as "first_name" | "middle_name" | "last_name", event.target.value)}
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
          {employmentOptions.map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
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

const saveFieldNames: Record<string, string> = {
  first_name: "First name",
  middle_name: "Middle name",
  last_name: "Last name",
  date_of_birth: "Date of birth",
  residential_address: "Residential address",
  nationality: "Nationality",
  residenceCountry: "Country",
  residenceRegion: "City",
  occupation: "Occupation",
  employment_status: "Employment status",
  employer_name: "Place of work",
  mobile: "Mobile number",
};

function requiredFieldMessage(field: string | undefined): string {
  const name = field ? saveFieldNames[field] ?? field : "";
  return name ? `${name} is required.` : "A required field is still empty.";
}

function saveFailure(result: { error: string; field?: string }): string {
  if (result.field === "mobile") {
    return "Enter the mobile number after the country code.";
  }
  if (result.field === "date_of_birth") {
    return "Date of birth can be left empty, or choose a complete date.";
  }
  if (result.field === "nationality") {
    return "Choose a nationality from the list.";
  }
  if (result.field === "residenceRegion") {
    return "Choose a city listed for this country.";
  }
  if (result.field === "residenceCountry" && result.error === "invalid") {
    return "Choose a country from the list.";
  }
  if (result.error === "field_required") {
    return requiredFieldMessage(result.field);
  }
  const name = result.field ? saveFieldNames[result.field] ?? result.field : "";
  return name ? `${name} could not be saved.` : "The entered details could not be saved.";
}
