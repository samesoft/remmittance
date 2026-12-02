"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiDownload, apiRequest, formatMinor, idempotencyKey } from "../../../lib/api";
import { useSessionToken } from "../../../lib/use-session-token";

type Receipt = {
  id: string;
  transferReference: string;
  sourceAmountMinor: number;
  feeMinor: number;
  totalMinor: number;
  currencyCode: string;
  status: string;
  notice?: string;
  customerRole: string;
  senderName: string;
  receiverName: string;
  businessName?: string | null;
};

type Draft = {
  id: string;
  transferReference: string;
  status: string;
  sourceAmountMinor: number;
  feeMinor: number;
  totalMinor?: number;
  currencyCode?: string;
  chargedPercent?: string | null;
  senderName: string;
  receiverName: string;
  reviewed: boolean;
  sendReceiptReady?: boolean;
};

type IssuedReceipt = {
  lines: string[];
};

export default function TransferPage() {
  const params = useParams<{ transferId: string }>();
  const transferId = params.transferId;
  const token = useSessionToken();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [issued, setIssued] = useState<IssuedReceipt | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmReview, setConfirmReview] = useState(false);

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
    if (receiptResult.ok) {
      const type = receiptResult.data.customerRole === "sender" ? "SEND" : "PAYOUT";
      const issuedResult = await apiRequest<IssuedReceipt>(
        `/transfers/${transferId}/issued-receipt?type=${type}`,
        token,
      );
      setIssued(issuedResult.ok ? issuedResult.data : null);
    } else {
      setIssued(null);
    }
    if (!receiptResult.ok && !draftResult.ok) {
      setError(receiptResult.error);
    } else {
      setError("");
    }
  }

  useEffect(() => {
    void load();
  }, [token, transferId]);

  async function command(path: string, key?: string, body?: Record<string, boolean>) {
    const result = await apiRequest<{ confirmationRequired?: boolean; notice?: string; decision?: string }>(path, token, {
      method: "POST",
      headers: key ? { "idempotency-key": key } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.data.confirmationRequired) {
      setConfirmReview(true);
      setNotice(result.data.notice ?? "This amount requires compliance approval. The receiver cannot collect until approved.");
      return;
    }
    if (result.data.decision === "BLOCK_AT_COUNTER") {
      setConfirmReview(false);
      setNotice(result.data.notice ?? "This amount cannot be sent under the applicable rule.");
      await load();
      return;
    }
    setConfirmReview(false);
    setNotice("Saved.");
    await load();
  }

  const title = receipt?.transferReference ?? draft?.transferReference ?? "Transfer";
  const amount = receipt?.sourceAmountMinor ?? draft?.sourceAmountMinor;

  return (
    <section>
      <h1>{title}</h1>
      {receipt ? (
        <div>
          {issued ? <pre>{issued.lines.join("\n")}</pre> : null}
          <p>
            {issued ? "" : receipt.businessName ? `${receipt.businessName} · ` : ""}
            {receipt.senderName} to {receipt.receiverName} · send {formatMinor(receipt.sourceAmountMinor, receipt.currencyCode)} · fee{" "}
            {formatMinor(receipt.feeMinor, receipt.currencyCode)} · total {formatMinor(receipt.totalMinor, receipt.currencyCode)} ·{" "}
            {receipt.notice ?? receipt.status} · you {receipt.customerRole === "sender" ? "sent" : "paid out"}
          </p>
        </div>
      ) : null}
      {draft?.sendReceiptReady === false ? (
        <p className="error">
          This outlet has no published send-receipt issuer. Commit stays blocked until Local issuer & printing publishes one.
        </p>
      ) : null}
      {draft ? (
        <p>
          Draft for {draft.senderName} to {draft.receiverName} · send {formatMinor(draft.sourceAmountMinor, draft.currencyCode)} · fee{" "}
          {draft.chargedPercent ? `${draft.chargedPercent}% · ` : ""}
          {formatMinor(draft.feeMinor, draft.currencyCode)} · total{" "}
          {formatMinor(draft.totalMinor ?? draft.sourceAmountMinor + draft.feeMinor, draft.currencyCode)} ·{" "}
          {draft.reviewed ? "reviewed" : "not reviewed"}
        </p>
      ) : null}
      {amount !== undefined && !receipt ? <p>{formatMinor(amount)}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
      {draft?.status === "DRAFT" ? (
        <p>
          Receiver: {draft.receiverName || "Not selected"}
          {draft.receiverName ? "" : (
            <>
              {" · "}
              <Link href="/desk/transfers/new">Choose the receiver on this transfer</Link>
            </>
          )}
        </p>
      ) : null}
      <div className="actions">
        {draft && !draft.reviewed ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/review`)}>
            Review
          </button>
        ) : null}
        {draft?.status === "DRAFT" ? (
          <button
            type="button"
            disabled={draft.sendReceiptReady === false}
            onClick={() => void command(`/transfers/${transferId}/commit`, idempotencyKey())}
          >
            Commit
          </button>
        ) : null}
        {issued ? (
          <button
            type="button"
            onClick={() => {
              const type = receipt?.customerRole === "sender" ? "SEND" : "PAYOUT";
              void apiDownload(`/transfers/${transferId}/issued-receipt.pdf?type=${type}`, token).then((result) => {
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                const url = URL.createObjectURL(result.blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = result.fileName;
                link.click();
                URL.revokeObjectURL(url);
              });
            }}
          >
            PDF
          </button>
        ) : null}
        {draft?.status === "DRAFT" ? (
          <button type="button" onClick={() => void command(`/transfers/${transferId}/cancellation`, idempotencyKey())}>
            Cancel
          </button>
        ) : null}
        {receipt || draft ? (
          <button
            type="button"
            onClick={() => void command(`/transfers/${transferId}/submission`, idempotencyKey(), { confirmReview })}
          >
            {confirmReview ? "Submit for review" : "Submit"}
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
