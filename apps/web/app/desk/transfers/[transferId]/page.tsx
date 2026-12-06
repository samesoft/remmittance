"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiDownload, apiRequest, formatMinor } from "../../../lib/api";
import { IssuedReceiptSlip } from "../../../ui/issued-receipt";
import { cancelTransfer, completeTransfer } from "../../../lib/transfer-complete";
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
  const [busy, setBusy] = useState(false);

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

  async function finish(): Promise<void> {
    setBusy(true);
    setError("");
    const result = await completeTransfer(token, transferId, {
      reviewed: draft?.reviewed === true,
      confirmReview: true,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice(result.notice);
    await load();
  }

  async function drop(): Promise<void> {
    setBusy(true);
    setError("");
    const result = await cancelTransfer(token, transferId);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice("Cancelled.");
    await load();
  }

  const title = receipt?.transferReference ?? draft?.transferReference ?? "Transfer";
  const amount = receipt?.sourceAmountMinor ?? draft?.sourceAmountMinor;

  return (
    <section>
      <h1>{title}</h1>
      {receipt && issued ? (
        <IssuedReceiptSlip
          title={receipt.customerRole === "sender" ? "Sender receipt" : "Payout receipt"}
          lines={issued.lines}
          onPrint={() => window.print()}
          onPdf={() => {
            const type = receipt.customerRole === "sender" ? "SEND" : "PAYOUT";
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
        />
      ) : null}
      {receipt ? (
        <div>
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
          Commit stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.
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
        {draft?.status === "DRAFT" ? (
          <button type="button" disabled={busy || draft.sendReceiptReady === false} onClick={() => void finish()}>
            Complete
          </button>
        ) : null}
        {draft?.status === "DRAFT" ? (
          <button type="button" disabled={busy} onClick={() => void drop()}>
            Cancel
          </button>
        ) : null}
      </div>
    </section>
  );
}
