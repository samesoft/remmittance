"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { saveControl } from "../../ui/save-lock";
import { LoadingState } from "../../ui/states";
import { useSaveLock } from "../../ui/use-save-lock";

type HistoryEntry = {
  action: string;
  reason: string;
  at: string;
  rechecked: boolean;
};

type ComplianceCase = {
  id: string;
  transferReference: string;
  senderName: string;
  amountMinor: number;
  currencyCode: string;
  submittedAt: string;
  regionCode: string | null;
  purposeCode: string;
  triggers: string[];
  thresholdSource: string;
  priorCountedMinor: number;
  projectedTotalMinor: number;
  monthlyThresholdMinor: number | null;
  regionalMonthlyMinor: number | null;
  individualMonthlyMinor: number | null;
  transferRevision: number;
  caseStatus: string;
  remittanceStatus: string;
  notice: string | null;
  decisionChanged: boolean;
  history: HistoryEntry[];
};

type DecisionResponse = {
  applied: boolean;
  enqueued: boolean;
  notice: string | null;
  decisionChanged: boolean;
  case: ComplianceCase;
};

function amount(value: number | null, currency: string): string {
  if (value === null) {
    return "None";
  }
  return `${value.toLocaleString("en-US")} ${currency}`;
}

export default function ComplianceQueuePage() {
  const session = useSession();
  const [cases, setCases] = useState<ComplianceCase[]>([]);
  const [loaded, setLoaded] = useState(false);
  const saveLock = useSaveLock();
  const [selectedId, setSelectedId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingChange, setPendingChange] = useState<ComplianceCase | null>(null);

  async function load() {
    const result = await apiRequest<ComplianceCase[]>("/compliance/cases", session.token);
    setLoaded(true);
    if (!result.ok) {
      setCases([]);
      setError(
        result.status === 401 || result.status === 0
          ? "Sign in to open this queue."
          : result.status === 404
            ? "This queue requires the compliance reviewer permission."
            : result.error,
      );
      return;
    }
    setCases(result.data);
    setError("");
    if (!selectedId && result.data[0]) {
      setSelectedId(result.data[0].id);
    }
  }

  useEffect(() => {
    if (session.token) {
      void load();
    }
  }, [session.token]);

  const selected = pendingChange ?? cases.find((item) => item.id === selectedId) ?? null;

  async function decide(action: "APPROVE" | "REJECT" | "REQUEST_INFORMATION", confirmChange = false) {
    if (!selected) {
      return;
    }
    const caseId = selected.id;
    await saveLock.run(async () => {
    const result = await apiRequest<DecisionResponse>(`/compliance/cases/${caseId}/decision`, session.token, {
      method: "POST",
      body: JSON.stringify({
        action,
        reason,
        transferRevision: selected.transferRevision,
        confirmChange,
      }),
    });
    if (!result.ok) {
      setNotice("");
      setError(result.error);
      return;
    }
    if (result.data.decisionChanged) {
      setPendingChange(result.data.case);
      setNotice(result.data.notice ?? "The applicable rule changed.");
      setError("");
      return;
    }
    setPendingChange(null);
    setNotice(
      result.data.notice ??
        (result.data.enqueued
          ? "Approved. Payout has been queued once."
          : result.data.applied
            ? "Decision recorded. Approval alone is not payment."
            : "No decision was recorded."),
    );
    setError("");
    setReason("");
    await load();
    }, action);
  }

  return (
    <main className="desk-main">
      <h1>Pending transfers</h1>
      <p>
        {session.principal?.platformRoles.includes("PLATFORM_COMPLIANCE")
          ? "Compliance review for every company. Document files stay on the document reviewer permission."
          : "Compliance review for this company. Document files stay on the document reviewer permission."}
      </p>
      <p><a href="/desk/compliance/report">Case report</a></p>
      {session.principal?.platformRoles.includes("PLATFORM_COMPLIANCE") ||
      session.principal?.platformRoles.includes("PLATFORM_ADMIN") ? (
        <p><a href="/desk/compliance/documents">Document lookup</a></p>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      {!loaded && !error ? <LoadingState label="Loading compliance cases." /> : null}
      {loaded && !error && cases.length === 0 ? <p>No transfers are waiting for review.</p> : null}
      <ul>
        {cases.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => { setSelectedId(item.id); setPendingChange(null); }}>
              {item.transferReference} · {item.senderName} · {amount(item.amountMinor, item.currencyCode)}
            </button>
          </li>
        ))}
      </ul>
      {selected ? (
        <section>
          <h2>{selected.transferReference}</h2>
          <p>Sender: {selected.senderName}</p>
          <p>Amount: {amount(selected.amountMinor, selected.currencyCode)}</p>
          <p>Submitted: {selected.submittedAt}</p>
          <p>Region: {selected.regionCode ?? "—"}</p>
          <p>Purpose: {selected.purposeCode}</p>
          <p>Why review was triggered: {selected.triggers.join(", ")}</p>
          <p>Binding threshold: {selected.thresholdSource}</p>
          <p>Prior usage: {amount(selected.priorCountedMinor, selected.currencyCode)}</p>
          <p>Projected monthly total: {amount(selected.projectedTotalMinor, selected.currencyCode)}</p>
          <p>Effective monthly threshold: {amount(selected.monthlyThresholdMinor, selected.currencyCode)}</p>
          <p>Regional monthly amount: {amount(selected.regionalMonthlyMinor, selected.currencyCode)}</p>
          <p>Individual monthly amount: {amount(selected.individualMonthlyMinor, selected.currencyCode)}</p>
          <p>Status: {selected.notice ?? selected.caseStatus}</p>
          <h3>Decision history</h3>
          {selected.history.length === 0 ? <p>No decision yet.</p> : null}
          <ul>
            {selected.history.map((entry) => (
              <li key={`${entry.at}-${entry.action}`}>
                {entry.action} · {entry.reason}
                {entry.rechecked ? " · rechecked" : ""}
              </li>
            ))}
          </ul>
          <label>
            Decision reason
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
          </label>
          <div>
            <button type="button" {...saveControl(saveLock.busy("APPROVE"), saveLock.pending)} onClick={() => void decide("APPROVE")}>
              {saveLock.busy("APPROVE") ? "Saving..." : "Approve this transfer"}
            </button>
            <button type="button" {...saveControl(saveLock.busy("REJECT"), saveLock.pending)} onClick={() => void decide("REJECT")}>
              {saveLock.busy("REJECT") ? "Saving..." : "Reject"}
            </button>
            <button type="button" {...saveControl(saveLock.busy("REQUEST_INFORMATION"), saveLock.pending)} onClick={() => void decide("REQUEST_INFORMATION")}>
              {saveLock.busy("REQUEST_INFORMATION") ? "Saving..." : "Request information"}
            </button>
            {pendingChange ? (
              <button type="button" {...saveControl(saveLock.busy("APPROVE"), saveLock.pending)} onClick={() => void decide("APPROVE", true)}>
                {saveLock.busy("APPROVE") ? "Saving..." : "Confirm approval with the current evaluation"}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </main>
  );
}
