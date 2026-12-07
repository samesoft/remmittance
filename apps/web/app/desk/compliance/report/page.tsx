"use client";

import { useEffect, useState } from "react";
import { apiDownload, apiRequest, formatMinor } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { complianceElapsedLabel } from "./elapsed";
import { ListPage } from "../../../ui/patterns";

type ReportRow = {
  caseId: string;
  transferReference: string;
  fromLabel: string | null;
  toLabel: string | null;
  amountMinor: number | null;
  currencyCode: string | null;
  triggerLabel: string | null;
  status: string;
  officerName: string | null;
  receivedAt: string | null;
  elapsedMinutes: number | null;
  elapsedKind: "open" | "resolved" | "unknown";
  complianceTimezone: string | null;
};

type ReportPage = {
  receivedDateLabel: string;
  rows: ReportRow[];
  total: number;
  limit: number;
  offset: number;
};

type TimelineEntry = {
  action: string;
  at: string;
  actorKind: string;
  actorName: string | null;
  reason: string | null;
};

type ReportDetail = ReportRow & {
  senderName: string | null;
  receiverName: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  queuedAt: string | null;
  firstReviewAt: string | null;
  resolvedAt: string | null;
  sendingTimezone: string | null;
  queueWaitMinutes: number | null;
  awaitingInformationMinutes: number | null;
  decisionReason: string | null;
  decisionAction: string | null;
  transferRevision: number | null;
  purposeLabel: string | null;
  workedBy: string[];
  timeline: TimelineEntry[];
};

type Options = {
  branches: Array<{ id: string; name: string | null }>;
  officers: Array<{ membershipId: string; name: string; branchName: string }>;
  corridors: string[];
};

type Filters = {
  receivedFrom: string;
  receivedTo: string;
  status: string;
  corridor: string;
  branchId: string;
  officerMembershipId: string;
  trigger: string;
  reference: string;
  sort: string;
  direction: string;
  offset: number;
};

const emptyFilters: Filters = {
  receivedFrom: "",
  receivedTo: "",
  status: "",
  corridor: "",
  branchId: "",
  officerMembershipId: "",
  trigger: "",
  reference: "",
  sort: "receivedAt",
  direction: "desc",
  offset: 0,
};

function stamp(value: string | null, zone: string | null): string {
  if (!value) {
    return "Unknown";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  const zoneLabel = zone && zone.length > 0 ? zone : "timezone unknown";
  try {
    const shown = new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone ?? "UTC",
    }).format(date);
    return `${shown} (${zoneLabel})`;
  } catch {
    return `${value} (${zoneLabel})`;
  }
}

function minutes(value: number | null): string {
  if (value === null) {
    return "Unknown";
  }
  return `${value.toFixed(2)} min`;
}

export default function ComplianceCaseReportPage() {
  const session = useSession();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState<ReportPage | null>(null);
  const [options, setOptions] = useState<Options>({ branches: [], officers: [], corridors: [] });
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [handoff, setHandoff] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);

  function query(next: Filters): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) {
      if (key === "offset") {
        if (value !== 0) {
          params.set(key, String(value));
        }
        continue;
      }
      if (typeof value === "string" && value.length > 0) {
        params.set(key, value);
      }
    }
    return params.toString();
  }

  function load(next: Filters) {
    if (!session.token) {
      return;
    }
    setPending(true);
    void apiRequest<ReportPage>(`/compliance/case-report?${query(next)}`, session.token).then((result) => {
      setPending(false);
      setLoaded(true);
      if (!result.ok) {
        setPage(null);
        setError(result.status === 404 ? "This report requires the compliance reviewer permission." : "The case report could not be loaded.");
        return;
      }
      setPage(result.data);
      setError("");
    });
  }

  function openDetail(caseId: string) {
    setSelectedId(caseId);
    setDetail(null);
    if (!session.token) {
      return;
    }
    void apiRequest<ReportDetail>(`/compliance/case-report/${caseId}`, session.token).then((result) => {
      if (!result.ok) {
        setError("That case could not be opened.");
        return;
      }
      setDetail(result.data);
      setError("");
    });
  }

  useEffect(() => {
    if (!session.token) {
      return;
    }
    load(emptyFilters);
    void apiRequest<Options>("/compliance/case-report/options", session.token).then((result) => {
      if (result.ok) {
        setOptions(result.data);
      }
    });
  }, [session.token]);

  function apply(next: Partial<Filters>) {
    const merged = { ...filters, ...next, offset: next.offset ?? 0 };
    setFilters(merged);
    load(merged);
  }

  async function act(path: string, body?: unknown) {
    if (!session.token || !detail) {
      return;
    }
    const result = await apiRequest(`/compliance/cases/${detail.caseId}/${path}`, session.token, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!result.ok) {
      setNotice("");
      setError(result.error === "forbidden" ? "The sending operator cannot approve that transfer." : "The case could not be updated.");
      return;
    }
    setNotice("The case activity was recorded.");
    setError("");
    setReason("");
    openDetail(detail.caseId);
    load(filters);
  }

  async function exportReport() {
    if (!session.token) {
      return;
    }
    const download = await apiDownload(`/compliance/case-report/export?${query(filters)}`, session.token);
    if (!download.ok) {
      setError(download.status === 404 ? "This export requires the compliance reviewer permission." : "The export could not be prepared.");
      return;
    }
    const url = URL.createObjectURL(download.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = download.fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  const rows = page?.rows ?? [];

  return (
    <ListPage
      className="ui-list-compact"
      header={
        <PageHeader
          title="Case report"
          description={page?.receivedDateLabel ?? "Received date uses the time the case was queued, read in the compliance timezone stored on the case."}
          action={<Button type="button" variant="secondary" onClick={() => void exportReport()}>Export</Button>}
        />
      }
      filters={
        <form
          className="ui-form"
          onSubmit={(event) => {
            event.preventDefault();
            apply({ offset: 0 });
          }}
        >
          <label>
            Received from
            <input type="date" value={filters.receivedFrom} onChange={(event) => setFilters({ ...filters, receivedFrom: event.target.value })} />
          </label>
          <label>
            Received to
            <input type="date" value={filters.receivedTo} onChange={(event) => setFilters({ ...filters, receivedTo: event.target.value })} />
          </label>
          <label>
            Status
            <select value={filters.status} onChange={(event) => apply({ status: event.target.value })}>
              <option value="">All statuses</option>
              <option value="OPEN">Open</option>
              <option value="INFORMATION_REQUESTED">Information requested</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </label>
          <label>
            Corridor
            <select value={filters.corridor} onChange={(event) => apply({ corridor: event.target.value })}>
              <option value="">All corridors</option>
              {options.corridors.map((corridor) => <option key={corridor} value={corridor}>{corridor}</option>)}
            </select>
          </label>
          <label>
            Branch
            <select value={filters.branchId} onChange={(event) => apply({ branchId: event.target.value })}>
              <option value="">All branches</option>
              {options.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name ?? branch.id}</option>)}
            </select>
          </label>
          <label>
            Officer
            <select value={filters.officerMembershipId} onChange={(event) => apply({ officerMembershipId: event.target.value })}>
              <option value="">All officers</option>
              {options.officers.map((officer) => (
                <option key={officer.membershipId} value={officer.membershipId}>{officer.name} · {officer.branchName}</option>
              ))}
            </select>
          </label>
          <label>
            Trigger
            <select value={filters.trigger} onChange={(event) => apply({ trigger: event.target.value })}>
              <option value="">All triggers</option>
              <option value="SINGLE">Single transfer</option>
              <option value="MONTHLY">Monthly</option>
            </select>
          </label>
          <label>
            Transaction reference
            <input value={filters.reference} onChange={(event) => setFilters({ ...filters, reference: event.target.value })} />
          </label>
          <Button type="submit" pending={pending} disabled={pending}>{pending ? "Loading..." : "Apply"}</Button>
        </form>
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <p>{notice}</p> : null}
      {loaded && rows.length === 0 && !error ? <EmptyState title="No cases" description="No compliance cases match these filters." /> : null}
      {rows.length > 0 ? (
        <DataTable
          caption="Compliance cases"
          columns={[
            { key: "case", header: "Case / Transfer" },
            { key: "route", header: "From → To" },
            { key: "amount", header: "Amount", align: "end" },
            { key: "trigger", header: "Trigger" },
            { key: "status", header: sortHeader("Status", "status", filters, apply) },
            { key: "officer", header: "Officer" },
            { key: "received", header: sortHeader("Received at", "receivedAt", filters, apply) },
            { key: "elapsed", header: sortHeader("Open age / Time to resolve", "elapsed", filters, apply) },
          ]}
          rows={rows.map((row) => ({
            id: row.caseId,
            selected: row.caseId === selectedId,
            onSelect: () => openDetail(row.caseId),
            cells: {
              case: row.transferReference,
              route: `${row.fromLabel ?? "Unknown"} → ${row.toLabel ?? "Unknown"}`,
              amount: row.amountMinor === null ? "Unknown" : formatMinor(row.amountMinor, row.currencyCode ?? "USD"),
              trigger: row.triggerLabel ?? "Unknown",
              status: row.status,
              officer: row.officerName ?? "Unassigned",
              received: stamp(row.receivedAt, row.complianceTimezone),
              elapsed: complianceElapsedLabel(row.elapsedMinutes, row.elapsedKind),
            },
          }))}
        />
      ) : null}
      {page && page.total > page.limit ? (
        <p>
          <Button type="button" variant="secondary" disabled={page.offset === 0} onClick={() => apply({ offset: Math.max(0, page.offset - page.limit) })}>Previous</Button>
          {" "}
          <Button type="button" variant="secondary" disabled={page.offset + page.limit >= page.total} onClick={() => apply({ offset: page.offset + page.limit })}>Next</Button>
          {" "}
          {page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} of {page.total}
        </p>
      ) : null}
      {detail ? (
        <section>
          <h2>{detail.transferReference}</h2>
          <p>Sender: {detail.senderName ?? "Unknown"}</p>
          <p>Receiver: {detail.receiverName ?? "Unknown"}</p>
          <p>Submitting operator: {detail.submittedByName ?? "Unknown"}</p>
          <p>Purpose: {detail.purposeLabel ?? "Unknown"}</p>
          <p>Submitted at: {stamp(detail.submittedAt, detail.sendingTimezone)} · sending timezone {detail.sendingTimezone ?? "unknown"}</p>
          <p>Queued at: {stamp(detail.queuedAt, detail.complianceTimezone)} · compliance timezone {detail.complianceTimezone ?? "unknown"}</p>
          <p>First review at: {stamp(detail.firstReviewAt, detail.complianceTimezone)}</p>
          <p>Resolved at: {stamp(detail.resolvedAt, detail.complianceTimezone)}</p>
          <p>Queue wait: {minutes(detail.queueWaitMinutes)}</p>
          <p>Time awaiting information: {minutes(detail.awaitingInformationMinutes)}. This is included in the elapsed time.</p>
          <p>Elapsed: {complianceElapsedLabel(detail.elapsedMinutes, detail.elapsedKind)}</p>
          <p>Decision: {detail.decisionAction ?? "None yet"}</p>
          <p>Decision reason: {detail.decisionReason ?? "None yet"}</p>
          <p>Worked by: {detail.workedBy.length > 0 ? detail.workedBy.join(", ") : "No review action yet"}</p>
          <h3>Who did what</h3>
          {detail.timeline.length === 0 ? <p>No activity yet.</p> : null}
          <ol>
            {detail.timeline.map((entry) => (
              <li key={`${entry.at}-${entry.action}-${entry.actorName ?? entry.actorKind}`}>
                {entry.action} · {entry.actorKind === "SYSTEM" ? "System" : entry.actorName ?? "Unknown"} · {stamp(entry.at, detail.complianceTimezone)}
                {entry.reason ? ` · ${entry.reason}` : ""}
              </li>
            ))}
          </ol>
          {detail.status === "OPEN" || detail.status === "INFORMATION_REQUESTED" ? (
            <form
              className="ui-form"
              onSubmit={(event) => {
                event.preventDefault();
              }}
            >
              <Button type="button" onClick={() => void act("review")}>Start review</Button>
              <label>
                Hand off to
                <select value={handoff} onChange={(event) => setHandoff(event.target.value)}>
                  <option value="">Choose an officer</option>
                  {options.officers.map((officer) => (
                    <option key={officer.membershipId} value={officer.membershipId}>{officer.name}</option>
                  ))}
                </select>
              </label>
              <Button type="button" variant="secondary" disabled={!handoff} onClick={() => void act("assignment", { membershipId: handoff })}>Hand off</Button>
              <label>
                Reason
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
              </label>
              <Button type="button" disabled={!reason || detail.transferRevision === null} onClick={() => void act("decision", { action: "APPROVE", reason, transferRevision: detail.transferRevision, confirmChange: false })}>Approve</Button>
              <Button type="button" variant="secondary" disabled={!reason || detail.transferRevision === null} onClick={() => void act("decision", { action: "REJECT", reason, transferRevision: detail.transferRevision })}>Reject</Button>
              <Button type="button" variant="secondary" disabled={!reason || detail.transferRevision === null} onClick={() => void act("decision", { action: "REQUEST_INFORMATION", reason, transferRevision: detail.transferRevision })}>Request information</Button>
              {detail.status === "INFORMATION_REQUESTED" ? (
                <Button type="button" variant="secondary" disabled={!reason} onClick={() => void act("information", { reason })}>Information received</Button>
              ) : null}
            </form>
          ) : null}
        </section>
      ) : null}
    </ListPage>
  );
}

function sortHeader(
  label: string,
  sort: string,
  filters: Filters,
  apply: (next: Partial<Filters>) => void,
) {
  const active = filters.sort === sort;
  const nextDirection = active && filters.direction === "asc" ? "desc" : "asc";
  return (
    <button type="button" onClick={() => apply({ sort, direction: nextDirection })}>
      {label}{active ? (filters.direction === "asc" ? " ↑" : " ↓") : ""}
    </button>
  );
}
