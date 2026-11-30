"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";

type Report = { findingCount: number; findings: Array<{ check: string; entityId: string }> };
type Signals = {
  stuckHolds: string[];
  failedScans: string[];
  pendingScans: string[];
  outboxFailures: string[];
  stuckOutbox: string[];
  unresolvedSubmissions: string[];
};
type Adjustment = {
  id: string;
  kind: string;
  status: string;
  amountMinor: number | null;
  proposedBy: string;
};

export default function ControlsPage() {
  const session = useSession();
  const finance = session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const [report, setReport] = useState<Report | null>(null);
  const [signals, setSignals] = useState<Signals | null>(null);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [error, setError] = useState("");

  async function load() {
    if (!session.token || !finance) {
      return;
    }
    const [books, monitor, proposed] = await Promise.all([
      apiRequest<Report>("/reconciliation/books", session.token),
      apiRequest<Signals>("/monitoring/signals", session.token),
      apiRequest<Adjustment[]>("/adjustments", session.token),
    ]);
    if (!books.ok) {
      setError(books.error);
      return;
    }
    if (!monitor.ok) {
      setError(monitor.error);
      return;
    }
    if (!proposed.ok) {
      setError(proposed.error);
      return;
    }
    setReport(books.data);
    setSignals(monitor.data);
    setAdjustments(proposed.data);
    setError("");
  }

  useEffect(() => {
    void load();
  }, [session.token, finance]);

  async function decide(id: string, decision: "approval" | "rejection") {
    const result = await apiRequest(`/adjustments/${id}/${decision}`, session.token, { method: "POST" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  return (
    <section>
      <h1>Controls</h1>
      <p>
        Reconciliation lists breaks. It does not release a hold or submit a payout. A provider timeout stays
        unresolved until a callback settles it.
      </p>
      {finance ? null : <p>These checks are limited to platform finance.</p>}
      {error ? <p className="error">{error}</p> : null}
      {report ? <p>{report.findingCount} reconciliation finding{report.findingCount === 1 ? "" : "s"}.</p> : null}
      <ul className="plain">
        {report?.findings.map((finding) => (
          <li key={`${finding.check}-${finding.entityId}`}>
            {finding.check} · {finding.entityId}
          </li>
        ))}
      </ul>
      {signals ? (
        <ul className="plain">
          <li>Stuck holds: {signals.stuckHolds.length}</li>
          <li>Failed scans: {signals.failedScans.length}</li>
          <li>Pending scans: {signals.pendingScans.length}</li>
          <li>Outbox failures: {signals.outboxFailures.length}</li>
          <li>Stuck outbox: {signals.stuckOutbox.length}</li>
          <li>Unresolved submissions: {signals.unresolvedSubmissions.length}</li>
        </ul>
      ) : null}
      <h2>Adjustments</h2>
      <ul className="plain">
        {adjustments.map((adjustment) => (
          <li key={adjustment.id}>
            {adjustment.kind} · {adjustment.amountMinor ?? "—"} · {adjustment.status}
            {adjustment.status === "PROPOSED" && adjustment.proposedBy !== session.principal?.appUserId ? (
              <span>
                {" "}
                <button type="button" onClick={() => void decide(adjustment.id, "approval")}>
                  Approve
                </button>
                <button type="button" onClick={() => void decide(adjustment.id, "rejection")}>
                  Reject
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
