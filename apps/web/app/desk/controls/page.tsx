"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import * as workspace from "../../lib/workspace";
import { Button, ButtonLink, DataTable, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { workspaceForPath } from "../../ui/workspace-nav";
import { adjustmentAmountText, adjustmentDateText, adjustmentKindLabel, adjustmentStatusLabel, reviewActions } from "./records";

type Adjustment = {
  id: string;
  kind: string;
  amountMinor: number | string | null;
  currencyCode?: string | null;
  reference: string | null;
  status: string;
  proposedBy: string;
  createdAt?: string | null;
};

type Load = { phase: "idle" } | { phase: "loading" } | { phase: "ready"; rows: Adjustment[] } | { phase: "error" };

export default function ControlsPage() {
  const session = useSession();
  const [stored, setStored] = useState({ workspaceId: "", membershipId: "", ready: false });
  const [load, setLoad] = useState<Load>({ phase: "idle" });
  const [actionError, setActionError] = useState("");
  const [pendingId, setPendingId] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const sync = () =>
      setStored({
        workspaceId: typeof window === "undefined" ? "" : window.sessionStorage.getItem("remit.workspaceId") ?? "",
        membershipId: workspace.readMembershipId(),
        ready: true,
      });
    sync();
    const stopWorkspace = typeof workspace.subscribeWorkspace === "function" ? workspace.subscribeWorkspace(sync) : () => undefined;
    const stopMembership = workspace.subscribeMembership(sync);
    return () => {
      stopWorkspace();
      stopMembership();
    };
  }, []);

  const principal = session.principal;
  const active = principal ? workspaceForPath(principal, "/desk/controls", stored.membershipId, stored.workspaceId) : null;
  const financeWorkspace = active?.kind === "funding";

  useEffect(() => {
    if (!stored.ready || !financeWorkspace || !session.token) {
      return;
    }
    let cancel = false;
    setLoad({ phase: "loading" });
    setActionError("");
    void apiRequest<Adjustment[]>("/adjustments", session.token).then((result) => {
      if (cancel) {
        return;
      }
      if (!result.ok || !Array.isArray(result.data)) {
        setLoad({ phase: "error" });
        return;
      }
      setLoad({ phase: "ready", rows: result.data });
    });
    return () => {
      cancel = true;
    };
  }, [stored.ready, financeWorkspace, session.token, refreshKey]);

  async function decide(id: string, decision: "approval" | "rejection") {
    const row = load.phase === "ready" ? load.rows.find((item) => item.id === id) : undefined;
    const actions = row && principal ? reviewActions(row, principal.appUserId) : { approve: false, reject: false };
    if (!row || (decision === "approval" && !actions.approve) || (decision === "rejection" && !actions.reject)) {
      return;
    }
    setPendingId(id);
    setActionError("");
    const result = await apiRequest(`/adjustments/${id}/${decision}`, session.token, { method: "POST" });
    setPendingId("");
    if (!result.ok) {
      setActionError(
        result.status === 403
          ? "Only a platform finance user can approve this adjustment."
          : "The adjustment could not be updated.",
      );
      return;
    }
    setRefreshKey((current) => current + 1);
  }

  if (!stored.ready || !principal) {
    return (
      <section className="agent-overview financial-controls">
        <p className="ui-loading" role="status">
          Loading.
        </p>
      </section>
    );
  }

  if (!financeWorkspace) {
    return (
      <section className="agent-overview financial-controls">
        <div className="dash-panel control-denied">
          <h1>This workspace cannot open financial controls.</h1>
          <ButtonLink href={active?.href ?? "/agent"} variant="secondary">
            Back to overview
          </ButtonLink>
        </div>
      </section>
    );
  }

  const rows = load.phase === "ready" ? load.rows : [];
  const actorId = principal.appUserId;
  const showDate = rows.some((row) => Boolean(row.createdAt));
  const showReview = rows.some((row) => {
    const actions = reviewActions(row, actorId);
    return actions.approve || actions.reject;
  });
  const columns = [
    ...(showDate ? [{ key: "date", header: "Date", label: "Date" }] : []),
    { key: "reference", header: "Reference", label: "Reference" },
    { key: "type", header: "Adjustment type", label: "Adjustment type" },
    { key: "amount", header: "Amount", label: "Amount", align: "end" as const },
    { key: "status", header: "Status", label: "Status" },
    ...(showReview ? [{ key: "review", header: "Review", label: "Review" }] : []),
  ];

  return (
    <section className="agent-overview financial-controls">
      <PageHeader
        title="Financial controls"
        description="A repayment or reversal stays unposted until a platform finance user approves it. A prepaid deposit posts when it is recorded on Funding."
      />
      <section className="dash-panel" aria-labelledby="adjustment-records" aria-busy={load.phase === "loading" || load.phase === "idle"}>
        <div className="dash-panel-bar">
          <h2 id="adjustment-records">Adjustment records</h2>
        </div>
        {actionError ? <InlineAlert tone="danger">{actionError}</InlineAlert> : null}
        {load.phase === "loading" || load.phase === "idle" ? (
          <p className="ui-loading" role="status">
            Loading adjustment records.
          </p>
        ) : null}
        {load.phase === "error" ? (
          <div className="control-error">
            <InlineAlert tone="danger">The adjustment list could not be loaded.</InlineAlert>
            <Button variant="secondary" onClick={() => setRefreshKey((current) => current + 1)}>
              Retry
            </Button>
          </div>
        ) : null}
        {load.phase === "ready" && rows.length === 0 ? <p>No adjustments.</p> : null}
        {load.phase === "ready" && rows.length > 0 ? (
          <DataTable
            caption="Adjustment records"
            columns={columns}
            rows={rows.map((row) => {
              const actions = reviewActions(row, actorId);
              return {
                id: row.id,
                cells: {
                  date: adjustmentDateText(row.createdAt),
                  reference: row.reference?.trim() ? row.reference : "—",
                  type: adjustmentKindLabel(row.kind),
                  amount: <span className="dash-num">{adjustmentAmountText(row.amountMinor, row.currencyCode)}</span>,
                  status: (
                    <StatusBadge
                      tone={
                        row.status === "POSTED"
                          ? "success"
                          : row.status === "REJECTED"
                            ? "danger"
                            : row.status === "PROPOSED"
                              ? "warning"
                              : "neutral"
                      }
                    >
                      {adjustmentStatusLabel(row.status)}
                    </StatusBadge>
                  ),
                  review:
                    actions.approve || actions.reject ? (
                      <span className="control-review">
                        {actions.approve ? (
                          <Button
                            variant="secondary"
                            disabled={pendingId !== ""}
                            onClick={() => void decide(row.id, "approval")}
                          >
                            Approve
                          </Button>
                        ) : null}
                        {actions.reject ? (
                          <Button
                            variant="secondary"
                            disabled={pendingId !== ""}
                            onClick={() => void decide(row.id, "rejection")}
                          >
                            Reject
                          </Button>
                        ) : null}
                      </span>
                    ) : (
                      "—"
                    ),
                },
              };
            })}
          />
        ) : null}
      </section>
    </section>
  );
}
