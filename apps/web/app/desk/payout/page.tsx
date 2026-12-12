"use client";

import { useState, type FormEvent } from "react";
import { saveControl } from "../../ui/save-lock";
import { useSaveLock } from "../../ui/use-save-lock";
import { apiRequest, formatMinor } from "../../lib/api";
import { useCountryCatalog } from "../../lib/country-catalog";
import { countryCodeFromEntry } from "../../lib/countries";
import { useSessionToken } from "../../lib/use-session-token";

type Preview = {
  id: string;
  transferReference: string;
  status: string;
  sourceAmountMinor: number;
  receiverName: string;
  payoutReceiptReady?: boolean;
  receiverDocumentRecorded?: boolean;
  payoutOtpRequired?: boolean;
};

type DocumentContentType = "application/pdf" | "image/jpeg" | "image/png";

function documentContentType(file: File, bytes: Uint8Array): DocumentContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-") {
    return "application/pdf";
  }
  return null;
}

function payoutError(code: string): string {
  if (code === "not_found") {
    return "No payout is open for this id at your branch. The receiver city has to be your branch city, and the transfer has to be waiting for payout.";
  }
  if (code === "invalid_request") {
    return "Enter the transfer id or the TRF reference.";
  }
  if (code === "receiver_document_required") {
    return "Enter the name printed on the receiver's document and attach that file before recording the payout. The sending desk does not keep the file.";
  }
  if (code === "receiver_document_on_file") {
    return "This receiver already has a document. This payout uses that record and does not change their name.";
  }
  if (code === "issuer_setup_required") {
    return "Recording the payout stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.";
  }
  if (code === "payout_already_recorded") {
    return "This payout is already recorded.";
  }
  if (code === "payout_otp_required") {
    return "Send a code to the customer's number, then enter that code with the transfer id.";
  }
  if (code === "payout_otp_invalid") {
    return "That code does not match. Ask the customer for the code they received.";
  }
  if (code === "payout_otp_wait") {
    return "Wait a moment before sending another code.";
  }
  if (code === "customer_number_mismatch") {
    return "That number is not this receiver's current contact.";
  }
  if (code === "payout_otp_not_sent") {
    return "The code could not be sent. Try again.";
  }
  return code;
}

export default function PayoutPage() {
  const token = useSessionToken();
  const countries = useCountryCatalog(token);
  const [transferId, setTransferId] = useState("");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [documentType, setDocumentType] = useState("NATIONAL_ID");
  const [givenName, setGivenName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [customerNumber, setCustomerNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const saveLock = useSaveLock();

  async function loadPreview(key: string): Promise<Preview | null> {
    const result = await apiRequest<Preview>(`/transfers/${encodeURIComponent(key)}/payout`, token);
    if (!result.ok) {
      setPreview(null);
      setError(result.error);
      return null;
    }
    setPreview(result.data);
    setError("");
    return result.data;
  }

  async function openPreview(event: FormEvent) {
    event.preventDefault();
    setNotice("");
    await saveLock.run(async () => {
      await loadPreview(transferId.trim());
    }, "preview");
  }

  async function saveDocument(form: FormData, key: string, issuingCountryCode: string): Promise<boolean> {
    const file = form.get("file");
    const hasFile = file instanceof File && file.size > 0;
    if (!hasFile) {
      setError("Attach the document the receiver presents.");
      return false;
    }
    if (!givenName.trim() || !familyName.trim()) {
      setError("Enter the given name and family name printed on the document.");
      return false;
    }
    const bytes = await file.arrayBuffer();
    const contentType = documentContentType(file, new Uint8Array(bytes));
    if (!contentType) {
      setError("Use a JPEG, PNG, or PDF. The file has to be that kind of document, including a .jpeg photo.");
      return false;
    }
    const number = String(form.get("documentNumber") || "").trim();
    const selectedType = String(form.get("documentType"));
    const expiryDate = String(form.get("expiryDate") || "").trim();
    if (selectedType === "PASSPORT" && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      setError("Enter the passport expiry date.");
      return false;
    }
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `/transfers/${encodeURIComponent(key)}/payout-document`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          documentType: selectedType,
          issuingCountry: issuingCountryCode,
          expiryDate: expiryDate || undefined,
          fileName: file.name,
          contentType,
          byteSize: bytes.byteLength,
          documentNumber: number || undefined,
          givenName: givenName.trim(),
          middleName: middleName.trim() || undefined,
          familyName: familyName.trim(),
        }),
      },
    );
    if (!opened.ok) {
      setError(
        opened.error === "not_found" || opened.error === "receiver_document_on_file"
          ? payoutError(opened.error)
          : "The document could not be saved. Use a PDF, JPEG, or PNG under 10 MB, the name printed on the document, and a document number of 4 to 32 letters or digits.",
      );
      return false;
    }
    const uploaded = await apiRequest<{ scanStatus: string }>("/document-uploads", token, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", "upload-token": opened.data.uploadToken },
      body: bytes,
    });
    if (!uploaded.ok) {
      setError(
        uploaded.error === "not_found"
          ? "The document upload expired. Choose the file again."
          : "The document could not be stored. Choose the JPEG, PNG, or PDF again.",
      );
      return false;
    }
    if (uploaded.data.scanStatus === "REJECTED") {
      setError("That file was not accepted. Choose the document again.");
      return false;
    }
    setNotice(
      uploaded.data.scanStatus === "CLEAN"
        ? "Receiver document stored. The name on the document is now the customer record."
        : `Receiver document stored with scan ${uploaded.data.scanStatus}. The customer name updates when the scan is clean.`,
    );
    return true;
  }

  async function sendCode() {
    const mobile = customerNumber.replace(/[\s()-]/g, "");
    if (!/^\+[1-9]\d{1,14}$/.test(mobile)) {
      setError("Enter the customer number with the country code, such as +254712345678.");
      return;
    }
    setNotice("");
    await saveLock.run(async () => {
      const result = await apiRequest<{ expiresAt: string }>(
        `/transfers/${encodeURIComponent(transferId.trim())}/payout-otp`,
        token,
        { method: "POST", body: JSON.stringify({ mobile }) },
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError("");
      setNotice("Code sent to that number. Ask the customer for it, then enter it here.");
    }, "otp");
  }

  async function perform(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const key = transferId.trim();
    const documentOnFile = preview?.receiverDocumentRecorded === true;
    const issuingCountryCode = countryCodeFromEntry(issuingCountry, countries);
    if (!documentOnFile && !issuingCountryCode) {
      setError("Choose the issuing country, or type its full name.");
      return;
    }
    if (preview?.payoutOtpRequired && !/^\d{6}$/.test(otp.trim())) {
      setError("payout_otp_required");
      return;
    }
    await saveLock.run(async () => {
    if (!documentOnFile) {
      const saved = await saveDocument(form, key, issuingCountryCode ?? "");
      if (!saved) {
        return;
      }
    }
    const refreshed = await loadPreview(key);
    if (!refreshed) {
      return;
    }
    const result = await apiRequest(`/transfers/${encodeURIComponent(key)}/payout`, token, {
      method: "POST",
      body: /^\d{6}$/.test(otp.trim()) ? JSON.stringify({ otp: otp.trim() }) : undefined,
    });
    if (!result.ok) {
      setError(payoutError(result.error));
      return;
    }
    setNotice(
      "Payout recorded and the journal is posted. The receiver's document stays on file, and this transfer now belongs in your history for the receiver.",
    );
    setError("");
    setPreview(null);
    setIssuingCountry("");
    setDocumentType("NATIONAL_ID");
    setGivenName("");
    setMiddleName("");
    setFamilyName("");
    setCustomerNumber("");
    setOtp("");
    formElement.reset();
    }, "record");
  }

  return (
    <section className="payout-desk">
      <h1>Payout</h1>
      <p className="hint">
        Opening this screen does not add the transfer to your history. Recording the payout does. The receiver city has to be this branch city.
      </p>
      <form className="payout-lookup" onSubmit={openPreview}>
        <label>
          Transfer id
          <input
            value={transferId}
            onChange={(event) => setTransferId(event.target.value)}
            placeholder="TRF reference or transfer id"
            required
          />
        </label>
        <button type="submit" {...saveControl(saveLock.busy("preview"), saveLock.pending)}>
          {saveLock.busy("preview") ? "Loading..." : "Preview"}
        </button>
      </form>
      {preview ? (
        <form className="payout-record" onSubmit={(event) => void perform(event)}>
          <p className="payout-summary">
            {preview.transferReference} · {preview.receiverName} · {formatMinor(preview.sourceAmountMinor)} · {preview.status}
          </p>
          {preview.payoutReceiptReady === false ? (
            <p className="error">
              Recording the payout stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.
            </p>
          ) : null}
          {preview.payoutOtpRequired ? (
            <>
              <h2>Customer code</h2>
              <p className="hint">
                Enter the receiver's current mobile, including the country code. The code is sent to that number. Recording the payout needs that code and this transfer id.
              </p>
              <div className="payout-fields">
                <label>
                  Customer number
                  <input
                    value={customerNumber}
                    onChange={(event) => setCustomerNumber(event.target.value)}
                    placeholder="+254712345678"
                    autoComplete="off"
                    inputMode="tel"
                  />
                </label>
                <label>
                  Code
                  <input
                    value={otp}
                    onChange={(event) => setOtp(event.target.value)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                  />
                </label>
              </div>
              <button type="button" onClick={() => void sendCode()} {...saveControl(saveLock.busy("otp"), saveLock.pending)}>
                {saveLock.busy("otp") ? "Sending..." : "Send code"}
              </button>
            </>
          ) : null}
          <h2>Receiver document</h2>
          <p className="hint">
            {preview.receiverDocumentRecorded
              ? "A document is already on file for this receiver. This payout uses that record and does not change their name. This screen does not open the file."
              : "Enter the name as it is printed on the document, even when the sender spelled it differently, and attach that JPEG, PNG, or PDF. A passport needs an expiry date. Other documents can leave that date blank. This screen does not open the file, and the sending desk cannot open it."}
          </p>
          {preview.receiverDocumentRecorded ? null : (
          <div className="payout-fields">
            <label>
              Given name on document
              <input value={givenName} onChange={(event) => setGivenName(event.target.value)} autoComplete="off" />
            </label>
            <label>
              Middle name on document
              <input value={middleName} onChange={(event) => setMiddleName(event.target.value)} autoComplete="off" />
            </label>
            <label>
              Family name on document
              <input value={familyName} onChange={(event) => setFamilyName(event.target.value)} autoComplete="off" />
            </label>
            <label>
              Type
              <select name="documentType" value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
                <option value="PASSPORT">Passport</option>
                <option value="NATIONAL_ID">National ID</option>
                <option value="RESIDENCE_PERMIT">Residence permit</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label>
              Issuing country
              <input
                name="issuingCountry"
                list="payout-issuing-countries"
                value={issuingCountry}
                onChange={(event) => setIssuingCountry(event.target.value)}
                placeholder="Kenya"
                autoComplete="off"
              />
              <datalist id="payout-issuing-countries">
                {countries.map((country) => (
                  <option key={country.code} value={country.name} />
                ))}
              </datalist>
            </label>
            <label>
              Document number
              <input name="documentNumber" autoComplete="off" />
            </label>
            <label>
              Expiry date
              <input name="expiryDate" type="date" />
            </label>
            <label>
              File
              <input
                name="file"
                type="file"
                accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
              />
            </label>
          </div>
          )}
          <button type="submit" {...saveControl(saveLock.busy("record"), saveLock.pending)}>
            {saveLock.busy("record") ? "Saving..." : "Record payout"}
          </button>
        </form>
      ) : null}
      {error ? <p className="error">{payoutError(error)}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
    </section>
  );
}
