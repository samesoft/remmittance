"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { blockedCustomerAutofill, callingCountries, digitPlaceholder, givenNameSaveAllowed, maskNationalDigits, mobileEntry } from "@remit/contracts";
import { DocumentCapture } from "../../intake/document-capture";
import { GivenNameField } from "../../intake/given-name-field";
import { apiRequest } from "../../lib/api";
import { useCountryCatalog } from "../../lib/country-catalog";
import { composeE164 } from "../../lib/countries";
import { readCounterTransfer, writeCounterTransfer } from "../../lib/counter-transfer";
import { useSession } from "../../lib/session";
import { readMembershipId, subscribeMembership } from "../../lib/workspace";
import { entryPreview } from "../../ui/preview-principals";

export type RegisteredSender = {
  intakeId: string;
  customerId: string;
  givenName: string;
  familyName: string;
  mobile: string | null;
};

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
  senderCountry: string | null;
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
type Suggestion = { fieldKey: string; label: string; value: string };

const employmentOptions = [
  ["employed", "Employed"],
  ["unemployed", "Unemployed"],
  ["self_employed", "Self-employed"],
  ["student", "Student"],
  ["retired", "Retired"],
  ["other", "Other"],
] as const;
const documentSuggestionKeys = new Set(["document_number", "issuing_country", "expiry"]);
const suggestionLabels: Record<string, string> = {
  given_names: "Given names",
  surname: "Surname",
  date_of_birth: "Date of birth",
};
const documentLabels: Record<string, string> = {
  PASSPORT: "Passport",
  NATIONAL_ID: "National ID",
  RESIDENCE_PERMIT: "Residence permit",
  OTHER: "Other document",
};

export function RegisterSender({
  initialMobile = "",
  initialDigits = "",
  initialCalling = "",
  fromTransfer = false,
  presentation = "page",
  onCancel,
  onRegistered,
}: {
  initialMobile?: string;
  initialDigits?: string;
  initialCalling?: string;
  fromTransfer?: boolean;
  presentation?: "page" | "modal";
  onCancel: () => void;
  onRegistered?: (sender: RegisteredSender) => void;
}) {
  const session = useSession();
  const router = useRouter();
  const countries = useCountryCatalog(session.token);
  const callingCodes = useMemo(() => {
    const allowed = new Set(countries.map((country) => country.code));
    return callingCountries().filter((country) => allowed.has(country.code));
  }, [countries]);
  const [membershipId, setMembershipId] = useState("");
  const [method, setMethod] = useState<"manual" | "scan" | "whatsapp">("manual");
  const [preview, setPreview] = useState<IntakePreview | null>(null);
  const [intakeId, setIntakeId] = useState("");
  const [linkIntakeId, setLinkIntakeId] = useState("");
  const [firstName, setFirstName] = useState("");
  const [nameReview, setNameReview] = useState(false);
  const [nameConfirmed, setNameConfirmed] = useState(false);
  const [suggestedGiven, setSuggestedGiven] = useState("");
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const nameEdited = useRef(false);
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>(() => initialAnswers(initialMobile));
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [phoneCountry, setPhoneCountry] = useState("");
  const [phoneChosen, setPhoneChosen] = useState(false);
  const [preferredCalling, setPreferredCalling] = useState(initialCalling);
  const [nationalNumber, setNationalNumber] = useState(initialDigits);
  const [mobileDigits, setMobileDigits] = useState(initialDigits);
  const [residenceCountry, setResidenceCountry] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [consent, setConsent] = useState(false);
  const [operatorCountry, setOperatorCountry] = useState("");
  const [operatorNumber, setOperatorNumber] = useState("");
  const [operatorConsent, setOperatorConsent] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const [copyNote, setCopyNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [statusAt, setStatusAt] = useState<"send" | "save" | "link">("send");
  const [pending, setPending] = useState(false);
  const openedReview = useRef(new Set<string>());
  const statusRef = useRef<HTMLParagraphElement>(null);
  const operatorMobileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const watched = [linkIntakeId, method === "manual" ? "" : intakeId].filter((id, index, all) => id.length > 0 && all.indexOf(id) === index);
    if (!session.token || watched.length === 0) {
      return;
    }
    let stopped = false;
    async function watchIntake(): Promise<void> {
      for (const id of watched) {
        if (stopped || openedReview.current.has(id)) {
          continue;
        }
        const result = await apiRequest<{ operatorStatus: string }>(`/customer-intakes/${id}`, session.token, {
          headers: { "x-membership-id": readMembershipId() },
        });
        if (stopped || !result.ok || result.data.operatorStatus !== "SUBMITTED") {
          continue;
        }
        openedReview.current.add(id);
        if (fromTransfer) {
          writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: "sender", pendingIntakeId: id });
        }
        router.push(`/desk/intake/${id}`);
        return;
      }
    }
    void watchIntake();
    const timer = window.setInterval(() => void watchIntake(), 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [fromTransfer, intakeId, linkIntakeId, method, router, session.token]);

  useEffect(() => {
    if (!error && !notice) {
      return;
    }
    statusRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, notice, statusAt]);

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
    setLinkIntakeId("");
    setFirstName("");
    setMiddleName("");
    setLastName("");
    setAnswers(initialAnswers(initialMobile));
    setSuggestions([]);
    setDocumentType("");
    setExpiryDate("");
    setIssuingCountry("");
    setDocumentNumber("");
    setError("");
    setMethod("manual");
    setManualLink("");
    setCopyNote("");
    setMobileDigits(initialDigits);
    setNationalNumber(initialDigits);
  }

  useEffect(() => {
    setMembershipId(readMembershipId());
    if (fromTransfer) {
      const stored = readCounterTransfer();
      writeCounterTransfer({ ...stored, pendingSlot: "sender", pendingIntakeId: "" });
    }
    return subscribeMembership(() => {
      setIntakeId("");
      setLinkIntakeId("");
      setFirstName("");
      setNameReview(false);
      setNameConfirmed(false);
      setSuggestedGiven("");
      setCropUrl(null);
      nameEdited.current = false;
      setMiddleName("");
      setLastName("");
      setAnswers(initialAnswers(initialMobile));
      setSuggestions([]);
      setError("");
      setNotice("");
      setMethod("manual");
      setManualLink("");
      setCopyNote("");
      setMobileDigits(initialDigits);
      setNationalNumber(initialDigits);
      setPreview(null);
      setMembershipId(readMembershipId());
    });
  }, [fromTransfer, initialCalling, initialDigits, initialMobile]);

  useEffect(() => {
    const stored = answers.mobile ?? "";
    const entry = mobileEntry(residenceCountry);
    if (!entry || !stored.startsWith(`+${entry.callingCode}`)) {
      return;
    }
    setMobileDigits(stored.slice(entry.callingCode.length + 1));
  }, [answers.mobile, residenceCountry]);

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
    return () => {
      active = false;
    };
  }, [session.token, membershipId]);

  useEffect(() => {
    const next = preview?.senderCountry ?? preview?.outletCountry ?? "";
    if (/^[A-Z]{2}$/.test(next) && next !== residenceCountry) {
      setResidenceCountry(next);
    }
  }, [preview?.senderCountry, preview?.outletCountry, residenceCountry]);

  useEffect(() => {
    if (phoneChosen && callingCodes.some((country) => country.code === phoneCountry)) {
      return;
    }
    const outlet = preview?.senderCountry ?? preview?.outletCountry ?? "";
    const matchingCalling = preferredCalling
      ? callingCodes.filter((country) => country.callingCode === preferredCalling)
      : [];
    const fromCalling = matchingCalling.find((country) => country.code === outlet) ?? matchingCalling[0];
    const fromOutlet = callingCodes.find((country) => country.code === outlet);
    const next = fromCalling?.code ?? fromOutlet?.code ?? callingCodes[0]?.code ?? "";
    if (next && next !== phoneCountry) {
      setPhoneCountry(next);
    }
  }, [callingCodes, phoneChosen, phoneCountry, preferredCalling, preview?.senderCountry, preview?.outletCountry]);

  useEffect(() => {
    if (!operatorCountry && phoneCountry) {
      setOperatorCountry(phoneCountry);
    }
  }, [operatorCountry, phoneCountry]);

  async function ensureSession(
    capture: "device" | "whatsapp",
    phone?: string,
    agreed?: boolean,
    options?: { keepExistingId?: boolean },
  ): Promise<StartedIntake | null> {
    if (!/^[A-Z]{2}$/.test(residenceCountry)) {
      setError("This agent has no country. Set the branch country or the main agent country before registering a sender.");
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
        consent: capture === "whatsapp" ? agreed ?? consent : undefined,
        residenceCountry,
        intakeRole: "SENDER",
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
    if (!(options?.keepExistingId && intakeId)) {
      setIntakeId(created.data.id);
    }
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
    setStatusAt("save");
    setError("");
    setNotice("");
    if (!/^[A-Z]{2}$/.test(residenceCountry)) {
      setError("This agent has no country. Set the branch country or the main agent country before registering a sender.");
      return;
    }
    if (!firstName.trim() || !lastName.trim()) {
      setError("First name and last name are required.");
      return;
    }
    if (method === "scan" && !givenNameSaveAllowed({ firstName, needsReview: nameReview, confirmed: nameConfirmed })) {
      setError("Confirm the first name or correct it before saving.");
      return;
    }
    const phoneEntry = mobileEntry(residenceCountry);
    const phone = phoneEntry ? composeE164(phoneEntry.callingCode, mobileDigits) : null;
    if (mobileDigits && phoneEntry && mobileDigits.length !== phoneEntry.digitCount) {
      setError(`Enter the ${phoneEntry.digitCount} digits of the mobile number.`);
      return;
    }
    if (mobileDigits && !phone) {
      setError("Enter the mobile number after the country code.");
      return;
    }
    if (method === "scan" && documentType === "PASSPORT" && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      setError("Enter the passport expiry date.");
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
      answers: nextAnswers,
      confirmNames: true,
      givenNameConfirmed: nameConfirmed || (nameReview && firstName.trim() !== suggestedGiven.trim()),
      ...scannedDocument(),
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
        setError("This agent has no country. Set the branch country or the main agent country before registering a sender.");
        return;
      }
      setNotice("Progress is saved. The customer is not ready to send until the remaining checks are complete.");
      return;
    }
    const registered = {
      intakeId: started.id,
      customerId: approved.data.customerId,
      givenName: firstName.trim(),
      familyName: lastName.trim(),
      mobile: phone,
    };
    if (fromTransfer) {
      writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: "sender", pendingIntakeId: started.id });
    }
    onRegistered?.(registered);
    if (!fromTransfer) {
      setNotice("Sender saved.");
      resetEntry();
    }
  }

  function selectedCallingCode(): string {
    return callingCodes.find((country) => country.code === phoneCountry)?.callingCode ?? "";
  }

  function customerMobile(): string | null {
    const phoneEntry = mobileEntry(residenceCountry);
    return phoneEntry ? composeE164(phoneEntry.callingCode, mobileDigits) : null;
  }

  function chooseMethod(next: "manual" | "scan" | "whatsapp"): void {
    setMethod(next);
    setError("");
    setNotice("");
    setCopyNote("");
    setManualLink("");
    if (next === "scan" && !intakeId) {
      void ensureSession("device");
    }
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

  function rememberTransferIntake(id: string): void {
    if (!fromTransfer) {
      return;
    }
    writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: "sender", pendingIntakeId: id });
  }

  function readyOperatorPhone(): string | null {
    const calling = callingCodes.find((country) => country.code === operatorCountry)?.callingCode ?? "";
    const phone = composeE164(calling, operatorNumber);
    if (!phone) {
      setError("Enter your mobile number.");
      operatorMobileRef.current?.focus();
      return null;
    }
    if (!operatorConsent) {
      setError("Confirm that the scan link should go to your phone.");
      return null;
    }
    return phone;
  }

  async function rememberCustomerMobile(id: string): Promise<void> {
    const phone = customerMobile();
    if (!phone) {
      return;
    }
    await apiRequest(`/customer-intakes/${id}`, session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ mobile: phone }),
    });
  }

  async function sendOperatorLink(copyOnly: boolean): Promise<void> {
    setStatusAt("send");
    setError("");
    setNotice("");
    setCopyNote("");
    const phone = readyOperatorPhone();
    if (!phone) {
      return;
    }
    setPending(true);
    const started = await ensureSession("whatsapp", phone, true, { keepExistingId: true });
    if (!started) {
      setPending(false);
      return;
    }
    setLinkIntakeId(started.id);
    rememberTransferIntake(started.id);
    await rememberCustomerMobile(started.id);
    if (copyOnly) {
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
      setNotice("Link created. Open it on your phone and scan the document.");
      return;
    }
    const sent = await apiRequest<{ deliveryStatus: string }>(`/customer-intakes/${started.id}/whatsapp-link`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!sent.ok) {
      setError("The link could not be sent to your phone. Create a link and open it there.");
      return;
    }
    setNotice(sent.data.deliveryStatus === "SENT"
      ? "The link was sent to your phone. Open it and scan the document."
      : "WhatsApp delivery failed. Create a link and open it on your phone.");
  }

  async function sendLink(): Promise<void> {
    setStatusAt("link");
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
    rememberTransferIntake(started.id);
  }

  async function createManualLink(): Promise<void> {
    setStatusAt("link");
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
    rememberTransferIntake(started.id);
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

  function scannedDocument(): { documentType?: string; issuingCountry?: string; expiryDate?: string; documentNumber?: string } {
    if (method !== "scan") {
      return {};
    }
    return {
      ...(documentType ? { documentType } : {}),
      ...( /^[A-Z]{2}$/.test(issuingCountry) ? { issuingCountry } : {}),
      ...( /^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ? { expiryDate } : {}),
      ...( /^[A-Za-z0-9]{4,32}$/.test(documentNumber) ? { documentNumber } : {}),
    };
  }

  function applyScannedDocument(review: { slots: Array<{ documentType: string; side: string; quality: string }>; suggestions: Array<{ fieldKey: string; value: string | null }> }): void {
    const front = review.slots.find((slot) => slot.side === "FRONT" && slot.quality === "ACCEPTED")
      ?? review.slots.find((slot) => slot.side === "FRONT");
    if (front && front.documentType in documentLabels) {
      setDocumentType(front.documentType);
    }
    const read = (key: string) => review.suggestions.find((field) => field.fieldKey === key)?.value?.trim() ?? "";
    const expiry = read("expiry");
    const country = read("issuing_country").toUpperCase();
    const number = read("document_number").replace(/[\s-]/g, "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
      setExpiryDate(expiry);
    }
    if (/^[A-Z]{2}$/.test(country)) {
      setIssuingCountry(country);
    }
    if (/^[A-Za-z0-9]{4,32}$/.test(number)) {
      setDocumentNumber(number);
    }
  }

  function applySuggestion(suggestion: Suggestion): void {
    if (blockedCustomerAutofill.includes(suggestion.fieldKey as typeof blockedCustomerAutofill[number])) {
      return;
    }
    if (suggestion.fieldKey === "first_name" || suggestion.fieldKey === "given_names") {
      nameEdited.current = true;
      setFirstName(suggestion.value);
      setNameConfirmed(suggestion.value.trim() !== suggestedGiven.trim());
    } else if (suggestion.fieldKey === "middle_name") {
      setMiddleName(suggestion.value);
    } else if (suggestion.fieldKey === "last_name" || suggestion.fieldKey === "surname") {
      setLastName(suggestion.value);
    } else {
      setAnswers((current) => ({ ...current, [suggestion.fieldKey]: suggestion.value }));
    }
    setSuggestions((current) => current.filter((item) => item.fieldKey !== suggestion.fieldKey));
  }

  const outletLabel = preview
    ? [preview.outletName, countryName(preview.senderCountry ?? preview.outletCountry)].filter((part) => part && part.length > 0).join(" · ")
    : "";
  const requiredEvidence = (preview?.documents ?? []).filter((document) => document.requirement === "REQUIRED");
  const listedFields = registrationFields(preview?.fields ?? []).filter((field) => fieldShown(field, answers));
  const searchedMobile = /^\+[1-9]\d{1,14}$/.test(answers.mobile ?? "") ? answers.mobile ?? "" : "";
  const formFields = searchedMobile && !listedFields.some((field) => field.fieldKey === "mobile")
    ? [{ fieldKey: "mobile", label: "Mobile number", effectiveRequirement: "optional" as const, requirement: "OPTIONAL" as const }, ...listedFields]
    : listedFields;
  function statusLine(where: "send" | "save" | "link") {
    if (statusAt !== where || (!error && !notice)) {
      return null;
    }
    const placement = where === "save" ? "intake-span intake-status" : "intake-status";
    if (error) {
      return <p ref={statusRef} className={`error ${placement}`} role="alert">{error}</p>;
    }
    return <p ref={statusRef} className={placement} role="status">{notice}</p>;
  }
  const form = (
    <>
      {outletLabel ? <p>{outletLabel}</p> : null}
      {presentation === "page" && fromTransfer ? <p><Link href="/desk/transfers/new">Back to transfer</Link></p> : null}
      {preview && !preview.available ? <p className="error">{preview.message}</p> : null}
      {preview?.available ? (
        <>
          {preview.available && !/^[A-Z]{2}$/.test(residenceCountry) ? (
            <p className="error">This agent has no country. Set the branch country or the main agent country before registering a sender.</p>
          ) : null}
          <div className="choice-row">
            <button type="button" aria-pressed={method === "manual"} onClick={() => chooseMethod("manual")}>Enter manually</button>
            <button type="button" className="secondary" aria-pressed={method === "scan"} onClick={() => chooseMethod("scan")}>Scan document</button>
            <button type="button" className="secondary" aria-pressed={method === "whatsapp"} onClick={() => chooseMethod("whatsapp")}>Send to customer</button>
          </div>
          {method === "scan" ? (
            <div className="scan-desk">
              {intakeId ? (
                <DocumentCapture
                  operatorToken={session.token}
                  membershipId={readMembershipId()}
                  intakeId={intakeId}
                  filesOnly
                  onCapturePreview={(previewImage) => {
                    if (previewImage.documentType === "PASSPORT" && previewImage.side === "FRONT") {
                      setCropUrl(previewImage.url);
                    }
                  }}
                  onReview={(review) => {
                    const labels = new Map((preview.fields ?? []).map((field) => [field.fieldKey, field.label]));
                    applyScannedDocument(review);
                    const given = review.suggestions.find((suggestion) => suggestion.fieldKey === "given_names");
                    if (!nameEdited.current) {
                      setSuggestedGiven(given?.value ?? "");
                      setNameReview(given?.nameReview === true);
                      setNameConfirmed(false);
                    }
                    setSuggestions(review.suggestions.flatMap((suggestion) => {
                      if (!suggestion.value || documentSuggestionKeys.has(suggestion.fieldKey) || blockedCustomerAutofill.includes(suggestion.fieldKey as typeof blockedCustomerAutofill[number])) {
                        return [];
                      }
                      return [{
                        fieldKey: suggestion.fieldKey,
                        label: labels.get(suggestion.fieldKey) ?? suggestionLabels[suggestion.fieldKey] ?? suggestion.fieldKey,
                        value: suggestion.value,
                      }];
                    }));
                  }}
                />
              ) : (
                <button type="button" disabled={pending} onClick={() => void ensureSession("device")}>
                  {pending ? "Preparing..." : "Prepare scan"}
                </button>
              )}
              <label>
                Calling code
                <select value={operatorCountry} onChange={(event) => setOperatorCountry(event.target.value)}>
                  {callingCodes.length === 0 ? <option value="">No countries yet</option> : null}
                  {callingCodes.map((option) => (
                    <option key={option.code} value={option.code}>{option.name} +{option.callingCode}</option>
                  ))}
                </select>
              </label>
              <label>
                Your mobile
                <input ref={operatorMobileRef} value={operatorNumber} inputMode="tel" onChange={(event) => setOperatorNumber(event.target.value)} />
              </label>
              <label className="inline">
                <input type="checkbox" checked={operatorConsent} onChange={(event) => setOperatorConsent(event.target.checked)} />
                My phone
              </label>
              <div className="actions">
                <button type="button" disabled={pending || callingCodes.length === 0} onClick={() => void sendOperatorLink(false)}>
                  {pending ? "Sending..." : "Send to my phone"}
                </button>
                <button type="button" className="secondary" disabled={pending || callingCodes.length === 0} onClick={() => void sendOperatorLink(true)}>
                  {pending ? "Saving..." : "Create link"}
                </button>
              </div>
              {statusLine("send")}
              {manualLink && method === "scan" ? (
                <label>
                  Scan link
                  <input id="registration-link" readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />
                </label>
              ) : null}
              {manualLink && method === "scan" ? <button type="button" onClick={copyManualLink}>Copy</button> : null}
              {copyNote && method === "scan" ? <p>{copyNote}</p> : null}
            </div>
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
              className="intake-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveSender();
              }}
            >
              {method === "scan" ? null : <p className="intake-span">Required fields are labeled Required. Date of birth can be left empty.</p>}
              {method === "scan" ? (
                <>
                  <label>
                    Document type
                    <select value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
                      <option value="">Choose</option>
                      {Object.entries(documentLabels).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Issuing country
                    <select value={issuingCountry} onChange={(event) => setIssuingCountry(event.target.value)}>
                      <option value="">Choose</option>
                      {countries.map((item) => (
                        <option key={item.code} value={item.code}>{item.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Expiry date{documentType === "PASSPORT" ? " · Required" : ""}
                    <input type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} />
                  </label>
                  <label>
                    Document number
                    <input value={documentNumber} onChange={(event) => setDocumentNumber(event.target.value.replace(/[\s-]/g, "").slice(0, 32))} />
                  </label>
                </>
              ) : null}
              {formFields.map((field) => (
                <IntakeControl
                  key={field.fieldKey}
                  field={field.fieldKey === "date_of_birth" ? { ...field, requirement: "OPTIONAL", effectiveRequirement: "optional" } : field}
                  country={residenceCountry}
                  countries={countries}
                  mobileDigits={mobileDigits}
                  onMobileDigits={setMobileDigits}
                  firstName={firstName}
                  middleName={middleName}
                  lastName={lastName}
                  value={answers[field.fieldKey] ?? ""}
                  scanName={method === "scan"}
                  nameReview={nameReview}
                  nameConfirmed={nameConfirmed}
                  suggestedGiven={suggestedGiven}
                  cropUrl={documentType === "PASSPORT" ? cropUrl : null}
                  onNameConfirmed={setNameConfirmed}
                  onName={(key, next) => {
                    if (key === "first_name") {
                      nameEdited.current = true;
                      const corrected = next.trim() !== suggestedGiven.trim();
                      setFirstName(next);
                      if (corrected) {
                        setNameConfirmed(true);
                      }
                    } else if (key === "middle_name") {
                      setMiddleName(next);
                    } else {
                      setLastName(next);
                    }
                  }}
                  onAnswer={(next) => setAnswers({ ...answers, [field.fieldKey]: next })}
                />
              ))}
              {requiredEvidence.length > 0 ? (
                <p className="intake-span">
                  Outstanding evidence: {requiredEvidence.map((document) => documentLabels[document.documentType] ?? document.documentType).join(", ")}.
                  You can save progress. The customer is not verified until this evidence is captured.
                </p>
              ) : null}
              <div className="actions intake-span">
                <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
                <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending || !/^[A-Z]{2}$/.test(residenceCountry)} aria-busy={pending || undefined}>
                  {pending ? "Saving..." : "Save sender & continue"}
                </button>
              </div>
              {statusLine("save")}
            </form>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendLink();
              }}
            >
              <p>The customer opens the link and scans the document.</p>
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
              <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending || callingCodes.length === 0} aria-busy={pending || undefined}>
                {pending ? "Sending..." : "Send a WhatsApp link"}
              </button>
              <button type="button" className={pending ? "is-pending" : undefined} disabled={pending || callingCodes.length === 0} aria-busy={pending || undefined} onClick={() => void createManualLink()}>
                {pending ? "Saving..." : "Create link"}
              </button>
              {statusLine("link")}
              {manualLink ? (
                <label>
                  Registration link
                  <input id="registration-link" readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} />
                </label>
              ) : null}
              <button type="button" disabled={!manualLink} onClick={copyManualLink}>Copy</button>
              {copyNote ? <p>{copyNote}</p> : null}
              <div className="actions">
                <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
              </div>
            </form>
          )}
        </>
      ) : null}
    </>
  );

  if (presentation === "modal") {
    return <div className="register-sender">{form}</div>;
  }

  return (
    <section className="intake-page">
      <p className="eyebrow">Desk</p>
      <h1>Register sender</h1>
      {form}
    </section>
  );
}

export function RegisterSenderDialog({
  initialMobile = "",
  initialDigits = "",
  initialCalling = "",
  onClose,
  onRegistered,
}: {
  initialMobile?: string;
  initialDigits?: string;
  initialCalling?: string;
  onClose: () => void;
  onRegistered: (sender: RegisteredSender) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      dialog.dataset.ignoreClose = "true";
      if (dialog.open) {
        dialog.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="register-dialog"
      aria-labelledby="register-sender-title"
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (dialog.dataset.ignoreClose === "true") {
          delete dialog.dataset.ignoreClose;
          return;
        }
        onClose();
      }}
    >
      <div className="register-dialog-head">
        <h2 id="register-sender-title">Register sender</h2>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
      <RegisterSender
        presentation="modal"
        fromTransfer
        initialMobile={initialMobile}
        initialDigits={initialDigits}
        initialCalling={initialCalling}
        onCancel={onClose}
        onRegistered={onRegistered}
      />
    </dialog>
  );
}

function initialAnswers(mobile: string): Record<string, string> {
  return /^\+[1-9]\d{1,14}$/.test(mobile) ? { mobile } : {};
}

const previewSenderForm: IntakePreview = {
  available: true,
  outletName: "Karamel Mall",
  outletCountry: "US",
  senderCountry: "US",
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
  scanName = false,
  nameReview = false,
  nameConfirmed = false,
  suggestedGiven = "",
  cropUrl = null,
  onNameConfirmed,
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
  scanName?: boolean;
  nameReview?: boolean;
  nameConfirmed?: boolean;
  suggestedGiven?: string;
  cropUrl?: string | null;
  onNameConfirmed?: (confirmed: boolean) => void;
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
  if (field.fieldKey === "first_name" && scanName) {
    return (
      <GivenNameField
        label={`${field.label}${mark}`}
        value={firstName}
        suggested={suggestedGiven}
        needsReview={nameReview}
        confirmed={nameConfirmed}
        cropUrl={cropUrl}
        allowCrop={Boolean(cropUrl)}
        onValue={(next, confirmed) => {
          onName("first_name", next);
          onNameConfirmed?.(confirmed);
        }}
        onConfirm={(confirmed) => onNameConfirmed?.(confirmed)}
      />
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
  if (result.field === "residenceCountry") {
    return "This agent has no country. Set the branch country or the main agent country before registering a sender.";
  }
  if (result.error === "given_name_review_required") {
    return "Confirm the first name or correct it before saving.";
  }
  if (result.error === "field_required") {
    return requiredFieldMessage(result.field);
  }
  const name = result.field ? saveFieldNames[result.field] ?? result.field : "";
  return name ? `${name} could not be saved.` : "The entered details could not be saved.";
}
