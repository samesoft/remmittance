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
        <div>
          {issued ? <pre>{issued.lines.join("\n")}</pre> : null}
          <p>
            {issued ? "" : receipt.businessName ? `${receipt.businessName} · ` : ""}
            {receipt.senderName} to {receipt.receiverName} · {formatMinor(receipt.sourceAmountMinor, receipt.currencyCode)} ·{" "}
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
          Draft for {draft.senderName} to {draft.receiverName} · source {draft.sourceAmountMinor} · fee {draft.feeMinor} ·{" "}
          {draft.reviewed ? "reviewed" : "not reviewed"}
        </p>
      ) : null}
      {amount !== undefined && !receipt ? <p>{formatMinor(amount)}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
      {draft?.status === "DRAFT" ? (
        <p>
          <Link href={`/desk/intake?role=SENDER&remittanceId=${transferId}`}>New sender</Link>
          {" · "}
          <Link href={`/desk/intake?role=RECEIVER&remittanceId=${transferId}`}>New receiver</Link>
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
