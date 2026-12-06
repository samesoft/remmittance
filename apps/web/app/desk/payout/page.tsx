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
};

function payoutError(code: string): string {
  if (code === "not_found") {
    return "No payout is open for this id at your branch. The receiver city has to be your branch city, and the transfer has to be waiting for payout.";
  }
  if (code === "invalid_request") {
    return "Enter the transfer id or the TRF reference.";
  }
  return code;
}

export default function PayoutPage() {
  const token = useSessionToken();
  const [transferId, setTransferId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function openPreview(event: FormEvent) {
    event.preventDefault();
    setNotice("");
    const key = transferId.trim();
    const result = await apiRequest<Preview>(`/transfers/${encodeURIComponent(key)}/payout`, token);
    if (!result.ok) {
      setPreview(null);
      setError(result.error);
      return;
    }
    setPreview(result.data);
    setError("");
  }

  async function perform() {
    const key = transferId.trim();
    const result = await apiRequest(`/transfers/${encodeURIComponent(key)}/payout`, token, { method: "POST" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Payout recorded. It now belongs in your history for the receiver.");
    setError("");
  }

  return (
    <section>
      <h1>Payout</h1>
      <p>Opening this screen does not add the transfer to your history. Recording the payout does.</p>
      <form onSubmit={openPreview}>
        <label>
          Transfer id
          <input value={transferId} onChange={(event) => setTransferId(event.target.value)} required />
        </label>
        <p>Use the transfer id or the TRF reference. The receiver city has to be this branch city.</p>
        <button type="submit">Preview</button>
      </form>
      {preview ? (
        <div>
          <p>
            {preview.transferReference} · {preview.receiverName} · {formatMinor(preview.sourceAmountMinor)} ·{" "}
            {preview.status}
          </p>
          {preview.payoutReceiptReady === false ? (
            <p className="error">
              Recording the payout stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.
            </p>
          ) : null}
          <button type="button" disabled={preview.payoutReceiptReady === false} onClick={() => void perform()}>
            Record payout
          </button>
        </div>
      ) : null}
      {error ? <p className="error">{payoutError(error)}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
    </section>
  );
}
