"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest, formatMinor, idempotencyKey } from "../../../lib/api";
import { useSessionToken } from "../../../lib/use-session-token";

type Receipt = {
  id: string;
  transferReference: string;
  sourceAmountMinor: number;
  currencyCode: string;
  status: string;
  customerRole: string;
  senderName: string;
  receiverName: string;
};

type Draft = {
  id: string;
  transferReference: string;
  status: string;
  sourceAmountMinor: number;
  feeMinor: number;
  senderName: string;
  receiverName: string;
  reviewed: boolean;
};

export default function TransferPage() {
  const params = useParams<{ transferId: string }>();
  const transferId = params.transferId;
  const token = useSessionToken();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    if (!token) {
      return;
    }
    const [receiptResult, draftResult] = await Promise.all([
      apiRequest<Receipt>(`/transfers/${transferId}`, token),
      apiRequest<Draft>(`/transfers/${transferId}/draft`, token),
    ]);
    setReceipt(receiptResult.ok ? receiptResult.data : null);
    setDraft(draftResult.ok ? draftResult.data : null);
    if (!receiptResult.ok && !draftResult.ok) {
      setError(receiptResult.error);
    } else {
      setError("");
    }
  }

  useEffect(() => {
    void load();
  }, [token, transferId]);

  async function command(path: string, key?: string) {
    const result = await apiRequest(path, token, {
      method: "POST",
      headers: key ? { "idempotency-key": key } : undefined,
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Saved.");
    await load();
  }

  const title = receipt?.transferReference ?? draft?.transferReference ?? "Transfer";
  const amount = receipt?.sourceAmountMinor ?? draft?.sourceAmountMinor;

  return (
    <section>
      <h1>{title}</h1>
      {receipt ? (
        <p>
          {receipt.senderName} to {receipt.receiverName} · {formatMinor(receipt.sourceAmountMinor, receipt.currencyCode)} ·{" "}
          {receipt.status} · you {receipt.customerRole === "sender" ? "sent" : "paid out"}
        </p>
      ) : null}
      {draft ? (
        <p>
          Draft for {draft.senderName} to {draft.receiverName} · source {draft.sourceAmountMinor} · fee {draft.feeMinor} ·{" "}
          {draft.reviewed ? "reviewed" : "not reviewed"}
        </p>
      ) : null}
      {amount !== undefined && !receipt ? <p>{formatMinor(amount)}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
      <div className="actions">
        {draft && !draft.reviewed ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/review`)}>
            Review
          </button>
        ) : null}
        {draft?.status === "DRAFT" ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/commit`, idempotencyKey())}>
            Commit
          </button>
        ) : null}
        {draft?.status === "DRAFT" ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/cancellation`, idempotencyKey())}>
            Cancel
          </button>
        ) : null}
        {receipt || draft ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/submission`, idempotencyKey())}>
            Submit
          </button>
        ) : null}
        {receipt || draft ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/dispatch`)}>
            Dispatch
          </button>
        ) : null}
      </div>
    </section>
  );
}
