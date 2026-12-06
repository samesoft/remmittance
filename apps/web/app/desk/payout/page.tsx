"use client";

import { useState, type FormEvent } from "react";
import { apiRequest, formatMinor } from "../../lib/api";
import { useSessionToken } from "../../lib/use-session-token";

type Preview = {
  id: string;
  transferReference: string;
  status: string;
  sourceAmountMinor: number;
  receiverName: string;
  payoutReceiptReady?: boolean;
  receiverDocumentRecorded?: boolean;
};

function payoutError(code: string): string {
  if (code === "not_found") {
    return "No payout is open for this id at your branch. The receiver city has to be your branch city, and the transfer has to be waiting for payout.";
  }
  if (code === "invalid_request") {
    return "Enter the transfer id or the TRF reference.";
  }
  if (code === "receiver_document_required") {
    return "Record the receiver's document before recording the payout. The sending desk does not keep that file.";
  }
  if (code === "issuer_setup_required") {
    return "Recording the payout stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.";
  }
  return code;
}

export default function PayoutPage() {
  const token = useSessionToken();
  const [transferId, setTransferId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
    await loadPreview(transferId.trim());
  }

  async function saveDocument(form: FormData, key: string): Promise<boolean> {
    const file = form.get("file");
    const hasFile = file instanceof File && file.size > 0;
    if (!hasFile) {
      return true;
    }
    const contentType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    const number = String(form.get("documentNumber") || "").trim();
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `/transfers/${encodeURIComponent(key)}/payout-document`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          documentType: String(form.get("documentType")),
          issuingCountry: String(form.get("issuingCountry")),
          fileName: file.name,
          contentType,
          byteSize: file.size,
          documentNumber: number || undefined,
        }),
      },
    );
    if (!opened.ok) {
      setError(
        opened.error === "not_found"
          ? payoutError("not_found")
          : "The document could not be saved. Use a PDF, JPEG, or PNG under 10 MB, and a document number of 4 to 32 letters or digits.",
      );
      return false;
    }
    const uploaded = await apiRequest<{ scanStatus: string }>("/document-uploads", token, {
      method: "PUT",
      headers: { "content-type": contentType, "upload-token": opened.data.uploadToken },
      body: await file.arrayBuffer(),
    });
    if (!uploaded.ok) {
      setError(
        uploaded.error === "not_found"
          ? "The document upload expired. Choose the file again."
          : "The document could not be saved. Use a PDF, JPEG, or PNG under 10 MB.",
      );
      return false;
    }
    setNotice(`Receiver document stored with scan ${uploaded.data.scanStatus}.`);
    return true;
  }

  async function perform(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const key = transferId.trim();
    const file = form.get("file");
    const hasFile = file instanceof File && file.size > 0;
    if (preview?.receiverDocumentRecorded !== true && !hasFile) {
      setError("Record the receiver's document before recording the payout.");
      return;
    }
    if (hasFile && !/^[A-Za-z]{2}$/.test(String(form.get("issuingCountry") || "").trim())) {
      setError("Enter the issuing country as two letters.");
      return;
    }
    const saved = await saveDocument(form, key);
    if (!saved) {
      return;
    }
    const refreshed = await loadPreview(key);
    if (!refreshed) {
      return;
    }
    const result = await apiRequest(`/transfers/${encodeURIComponent(key)}/payout`, token, { method: "POST" });
    if (!result.ok) {
      setError(payoutError(result.error));
      return;
    }
    setNotice("Payout recorded. The receiver's document is on file, and this transfer now belongs in your history for the receiver.");
    setError("");
    formElement.reset();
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
        <button type="submit">Preview</button>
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
          <h2>Receiver document</h2>
          <p className="hint">
            {preview.receiverDocumentRecorded
              ? "A document is already on file. Attach a file only when the one they present is a new one. This screen does not open the file."
              : "Record the document they present. The sending desk cannot open it, and this screen does not open the file."}
          </p>
          <div className="payout-fields">
            <label>
              Type
              <select name="documentType" defaultValue="NATIONAL_ID">
                <option value="PASSPORT">Passport</option>
                <option value="NATIONAL_ID">National ID</option>
                <option value="RESIDENCE_PERMIT">Residence permit</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label>
              Issuing country
              <input name="issuingCountry" maxLength={2} placeholder="KE" required={preview.receiverDocumentRecorded !== true} />
            </label>
            <label>
              Document number
              <input name="documentNumber" autoComplete="off" />
            </label>
            <label>
              File
              <input
                name="file"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                required={preview.receiverDocumentRecorded !== true}
              />
            </label>
          </div>
          <button type="submit">Record payout</button>
        </form>
      ) : null}
      {error ? <p className="error">{payoutError(error)}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
    </section>
  );
}
