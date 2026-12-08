"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { apiRequest, type ApiResult } from "../lib/api";
import { readCounterTransfer, startFreshTransfer } from "../lib/counter-transfer";
import {
  capacityText,
  countText,
  dashboardLoadError,
  displayAmount,
  filterDashboardRows,
  formatDashboardMoney,
  limitingReasonLabel,
  mainAgentNotices,
  metricUnavailable,
  principalText,
  refreshedLabel,
  sortDashboardRows,
  unavailableReason,
  visibleReport,
  type Capacity,
  type DashboardRow,
  type SortKey,
} from "../lib/dashboard-view";
import { useSession } from "../lib/session";
import { readMembershipId, subscribeMembership } from "../lib/workspace";
import { Button, ButtonLink, DataTable, EmptyState, FilterBar, PageHeader, Select, StatusBadge } from "./components";
import { ListPage } from "./patterns";
import { AccessDenied, ErrorState, LoadingState, StateNote } from "./states";
import { statusTone } from "./status";

type CountedBody = { count: number; principalMinor: string } | null;

type CapacityBody = Capacity;

type Metrics = { label: "Completed sends"; today: CountedBody; month: CountedBody };

type Report = {
  timezone: string | null;
  timezoneConfigured: boolean;
  currencyCode: string;
  currencyExponent: number | null;
  asOf: string;
};

type Summary = {
  completedSends: Metrics;
  availableToSend: CapacityBody;
};

type DashboardBody =
  | {
      permission: "dashboard.main_agent_report";
      membershipId: string;
      readOnly: true;
      reporting: Report;
      summary: Summary;
      pendingComplianceCount: number;
      rows: { items: BranchItem[]; nextCursor: string | null };
    }
  | {
      permission: "dashboard.branch_team_report";
      membershipId: string;
      readOnly: true;
      reporting: Report;
      summary: Summary;
      rows: { items: OperatorItem[]; nextCursor: string | null };
    }
  | {
      permission: "dashboard.operator_report";
      membershipId: string;
      readOnly: true;
      reporting: Report;
      summary: Summary;
      pendingReviewCount: number;
      openDraftId: string | null;
    };

type BranchItem = {
  subAgentId: string;
  code: string;
  name: string;
  status: string;
  assignedCapMinor: string | null;
  completedSends: Metrics;
  availableToSend: CapacityBody;
};

type OperatorItem = {
  membershipId: string;
  displayName: string;
  accessStatus: string;
  completedSends: Metrics;
  availableToSend: CapacityBody;
};

const capacityNote =
  "Available to send is the room left in the credit the main agent gave this branch. The amount due includes the fee. Submission checks funding and compliance again.";

const completedSendsDefinition =
  "Completed sends count the principal after payout. Fees are not included, and a reversal does not reduce this total.";

export function DashboardScreen() {
  const session = useSession();
  const pathname = usePathname();
  const [membershipId, setMembershipId] = useState("");
  const [loaded, setLoaded] = useState<{ membershipId: string; body: DashboardBody } | null>(null);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const body = visibleReport(membershipId, loaded);
  const membership = session.principal?.memberships.find((item) => item.id === membershipId);

  useEffect(() => {
    setMembershipId(readMembershipId());
    return subscribeMembership(() => {
      setQuery("");
      setError("");
      setDenied(false);
      setMembershipId(readMembershipId());
    });
  }, []);

  useEffect(() => {
    if (!session.token || !membershipId) {
      return;
    }
    let cancel = false;
    setError("");
    setDenied(false);
    void readDashboard(session.token, membershipId).then((result) => {
      if (cancel) {
        return;
      }
      if (!result.ok) {
        setLoaded((current) => (current?.membershipId === membershipId ? null : current));
        setDenied(result.status === 403);
        setError(result.status === 403 ? "" : dashboardLoadError);
        return;
      }
      setLoaded({ membershipId, body: result.data });
      setError("");
    });
    return () => {
      cancel = true;
    };
  }, [session.token, membershipId, refreshKey]);

  const rows = useMemo(() => (body ? displayRows(body) : []), [body]);
  const shown = useMemo(() => sortDashboardRows(filterDashboardRows(rows, query), sortKey), [rows, query, sortKey]);
  const refresh = () => setRefreshKey((current) => current + 1);

  if (pathname === "/agent") {
    if (denied) {
      return <AccessDenied title="Access denied" detail="This workspace cannot open this overview." />;
    }
    const loading = !membershipId || (!body && !error);
    const report = body?.permission === "dashboard.main_agent_report" ? body : null;
    return (
      <MainAgentOverview
        loading={loading}
        failed={!loading && (!report || !membership || Boolean(error))}
        businessName={membership?.businessName ?? ""}
        canPublishSendingRules={session.principal?.platformRoles.includes("PLATFORM_ADMIN") ?? false}
        body={report}
        rows={shown}
        query={query}
        sortKey={sortKey}
        onQuery={setQuery}
        onSort={setSortKey}
        onRefresh={refresh}
      />
    );
  }

  if (!membershipId || (!body && !error && !denied)) {
    return <LoadingState label="Loading the dashboard." />;
  }
  if (denied) {
    return <AccessDenied title="Access denied" detail="This workspace cannot open this overview." />;
  }
  if (error || !body || !membership) {
    return (
      <ErrorState
        title={dashboardLoadError}
        detail="The dashboard did not load. These figures are not shown as zero."
        onRetry={refresh}
      />
    );
  }

  const currency = body.reporting.currencyCode;
  const exponent = body.reporting.currencyExponent;
  const localDraft = readCounterTransfer();
  const draftOpen = Boolean(localDraft.sender || localDraft.receiver || localDraft.amount || localDraft.pendingIntakeId);
  const draftHref =
    body.permission === "dashboard.operator_report"
      ? body.openDraftId
        ? `/desk/transfers/${body.openDraftId}`
        : draftOpen
          ? "/desk/transfers/new"
          : ""
      : "";

  return (
    <ListPage
      header={
        <PageHeader
          title={body.permission === "dashboard.branch_team_report" ? membership.branchName : titleFor(body.permission)}
          description={descriptionFor(body, membership.businessName, membership.branchName)}
          action={
            <>
              <Button variant="secondary" onClick={refresh}>
                Refresh
              </Button>
              {body.permission === "dashboard.operator_report" ? (
                <>
                  <ButtonLink href="/desk/transfers/new" onClick={startFreshTransfer}>New transfer</ButtonLink>
                  <ButtonLink href="/desk/transfers/report" variant="secondary">Today's transfers</ButtonLink>
                  <ButtonLink href="/desk/transfers/unpaid" variant="secondary">Unpaid today</ButtonLink>
                  {draftHref ? (
                    <ButtonLink href={draftHref} variant="secondary">
                      Continue draft
                    </ButtonLink>
                  ) : null}
                  <ButtonLink href="/desk/intake" variant="secondary">
                    My intakes
                  </ButtonLink>
                </>
              ) : null}
            </>
          }
        />
      }
      filters={
        body.permission === "dashboard.operator_report" ? undefined : (
          <div className="dash-toolbar">
            <FilterBar
              id="dashboard-search"
              label={body.permission === "dashboard.main_agent_report" ? "Search branches" : "Search operators"}
              value={query}
              onChange={setQuery}
              placeholder="Name or code"
            />
            <label className="ui-field" htmlFor="dashboard-sort">
              Sort
              <Select id="dashboard-sort" value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)}>
                <option value="name">Name</option>
                <option value="available">Available to send</option>
                <option value="sentToday">Sent today</option>
              </Select>
            </label>
          </div>
        )
      }
    >
      <div className="ui-facts">
        <Fact
          prominent
          label={body.permission === "dashboard.main_agent_report" ? "Available funding" : "Available to send"}
          value={capacityText(body.summary.availableToSend, currency, exponent)}
          detail={limitingReasonLabel(body.summary.availableToSend.limitingReason)}
        />
        <Fact label="Sent today" value={principalText(body.summary.completedSends.today, currency, exponent)} detail="Completed sends" />
        <Fact label="Sent this month" value={principalText(body.summary.completedSends.month, currency, exponent)} detail="Completed sends" />
        {body.permission === "dashboard.main_agent_report" ? (
          <Fact label="Pending compliance" value={String(body.pendingComplianceCount)} detail="Transfers waiting for review" />
        ) : null}
        {body.permission === "dashboard.branch_team_report" ? (
          <Fact label="Transfers today" value={countText(body.summary.completedSends.today)} detail="Completed sends" />
        ) : null}
        {body.permission === "dashboard.operator_report" ? (
          <Fact label="My pending reviews" value={String(body.pendingReviewCount)} detail="Your sends waiting for compliance" />
        ) : null}
      </div>
      <StateNote>{capacityNote}</StateNote>
      {body.permission === "dashboard.operator_report" ? null : rows.length === 0 ? (
        <EmptyState
          title={body.permission === "dashboard.main_agent_report" ? "No branches" : "No operators"}
          description="This list includes branches and operators with no completed sends. None are assigned here."
        />
      ) : shown.length === 0 ? (
        <EmptyState title="No matches" description="Try another name or code." />
      ) : (
        <DataTable
          className="dash-table"
          caption={body.permission === "dashboard.main_agent_report" ? "My branches" : "My team"}
          columns={columnsFor(body.permission)}
          rows={shown.map((row) => ({
            id: row.id,
            cells: cellsFor(row, body.permission, currency, exponent),
          }))}
        />
      )}
    </ListPage>
  );
}

function MainAgentOverview({
  loading,
  failed,
  businessName,
  canPublishSendingRules,
  body,
  rows,
  query,
  sortKey,
  onQuery,
  onSort,
  onRefresh,
}: {
  loading: boolean;
  failed: boolean;
  businessName: string;
  canPublishSendingRules: boolean;
  body: Extract<DashboardBody, { permission: "dashboard.main_agent_report" }> | null;
  rows: DashboardRow[];
  query: string;
  sortKey: SortKey;
  onQuery: (value: string) => void;
  onSort: (value: SortKey) => void;
  onRefresh: () => void;
}) {
  const currency = body?.reporting.currencyCode ?? "";
  const exponent = body?.reporting.currencyExponent ?? null;
  const notices = body
    ? mainAgentNotices({
        timezoneConfigured: body.reporting.timezoneConfigured,
        canPublishSendingRules,
        fundingState: body.summary.availableToSend.state,
        missingBranchCap: body.rows.items.some((item) => item.assignedCapMinor == null),
      })
    : [];
  const calendarNotice = notices.find((notice) => notice.id === "dash-notice-timezone")?.id;
  const meta = body
    ? [
        body.reporting.currencyCode,
        body.reporting.timezoneConfigured && body.reporting.timezone ? body.reporting.timezone : "",
        `Updated ${refreshedLabel(body.reporting.asOf, body.reporting.timezoneConfigured ? body.reporting.timezone : "UTC")}`,
      ]
        .filter((part) => part.length > 0)
        .join(" · ")
    : "";

  return (
    <section className="agent-overview">
      <PageHeader
        title={businessName ? `${businessName} · Main-agent overview` : "Main-agent overview"}
        description={meta || undefined}
        action={
          body ? (
            <Button className="dash-refresh" variant="secondary" onClick={onRefresh}>
              Refresh
            </Button>
          ) : null
        }
      />
      {loading ? (
        <>
        <LoadingState label="Loading the dashboard." />
        <div className="dash-kpis" aria-busy="true" aria-label="Loading the dashboard.">
          {["Available funding", "Sent today", "Sent this month", "Pending compliance"].map((label) => (
            <div key={label} className="ui-fact dash-skeleton" />
          ))}
        </div>
        </>
      ) : null}
      {failed ? (
        <div className="ui-empty" role="alert">
          <h2>{dashboardLoadError}</h2>
          <p>The dashboard did not load. These figures are not shown as zero.</p>
          <Button variant="secondary" onClick={onRefresh}>
            Retry
          </Button>
        </div>
      ) : null}
      {body && !failed ? (
        <>
          {notices.map((notice) => (
            <p key={notice.id} id={notice.id} className="dash-notice" role="status">
              {notice.message}
              {notice.href && notice.hrefLabel ? (
                <>
                  {" "}
                  <Link href={notice.href}>{notice.hrefLabel}</Link>
                </>
              ) : null}
            </p>
          ))}
          <div className="dash-kpis">
            <Kpi
              label="Available funding"
              value={displayAmount(body.summary.availableToSend.amountMinor, currency, exponent)}
              unavailableLabel={unavailableReason(body.summary.availableToSend.limitingReason)}
              describedBy={notices.some((notice) => notice.id === "dash-notice-funding") ? "dash-notice-funding" : undefined}
            />
            <Kpi
              label="Sent today"
              value={displayAmount(body.summary.completedSends.today?.principalMinor ?? null, currency, exponent)}
              unavailableLabel="Reporting period is not available"
              describedBy={calendarNotice}
            />
            <Kpi
              label="Sent this month"
              value={displayAmount(body.summary.completedSends.month?.principalMinor ?? null, currency, exponent)}
              unavailableLabel="Reporting period is not available"
              describedBy={calendarNotice}
            />
            <Kpi label="Pending compliance" value={String(body.pendingComplianceCount)} detail="Transfers waiting for review" />
          </div>
          <p className="ui-hint" id="completed-sends-definition">
            {completedSendsDefinition}
          </p>
          <section className="dash-panel" aria-labelledby="my-branches">
            <div className="dash-panel-bar">
              <h2 id="my-branches">My branches</h2>
              <div className="dash-toolbar">
                <FilterBar id="dashboard-search" label="Search" value={query} onChange={onQuery} placeholder="Name or code" />
                <label className="ui-field" htmlFor="dashboard-sort">
                  Sort
                  <Select id="dashboard-sort" value={sortKey} onChange={(event) => onSort(event.target.value as SortKey)}>
                    <option value="name">Name</option>
                    <option value="available">Available to send</option>
                    <option value="sentToday">Sent today</option>
                  </Select>
                </label>
              </div>
            </div>
            {body.rows.items.length === 0 ? (
              <EmptyState title="No branches" description="This list includes branches with no completed sends. None are assigned here." />
            ) : rows.length === 0 ? (
              <EmptyState title="No matches" description="Try another name or code." />
            ) : (
              <DataTable
                className="dash-table"
                caption="My branches"
                columns={[
                  { key: "name", header: "Branch", priority: "primary" },
                  { key: "status", header: "Status", label: "Status", priority: "primary" },
                  { key: "cap", header: "Assigned cap", label: "Assigned cap", align: "end", priority: "secondary" },
                  {
                    key: "available",
                    header: <ColumnHelp label="Available to send" text={capacityNote} />,
                    label: "Available to send",
                    align: "end",
                    priority: "primary",
                  },
                  { key: "today", header: "Sent today", label: "Sent today", align: "end", priority: "primary" },
                  { key: "month", header: "Sent this month", label: "Sent this month", align: "end", priority: "secondary" },
                  { key: "count", header: "Transfers today", label: "Transfers today", align: "end", priority: "secondary" },
                ]}
                rows={rows.map((row) => ({
                  id: row.id,
                  cells: {
                    name: (
                      <div className="dash-branch">
                        <strong>{row.name}</strong>
                        {row.code ? <span className="dash-code">{row.code}</span> : null}
                        <details className="dash-expand">
                          <summary>More</summary>
                          <p>Assigned cap: {displayAmount(row.assignedCapMinor, currency, exponent)}</p>
                          <p>Sent this month: {displayAmount(row.sentMonth?.principalMinor ?? null, currency, exponent)}</p>
                          <p>Transfers today: {row.sentToday ? String(row.sentToday.count) : metricUnavailable}</p>
                        </details>
                      </div>
                    ),
                    status: <StatusBadge tone={statusTone(row.status)}>{statusLabel(row.status)}</StatusBadge>,
                    cap: <Amount minor={row.assignedCapMinor} currency={currency} exponent={exponent} label="No spending cap is assigned" />,
                    available: (
                      <Amount
                        minor={row.available.amountMinor}
                        currency={currency}
                        exponent={exponent}
                        label={unavailableReason(row.available.limitingReason)}
                      />
                    ),
                    today: (
                      <Amount
                        minor={row.sentToday?.principalMinor ?? null}
                        currency={currency}
                        exponent={exponent}
                        label="Reporting period is not available"
                        describedBy={calendarNotice}
                      />
                    ),
                    month: (
                      <Amount
                        minor={row.sentMonth?.principalMinor ?? null}
                        currency={currency}
                        exponent={exponent}
                        label="Reporting period is not available"
                        describedBy={calendarNotice}
                      />
                    ),
                    count: row.sentToday ? (
                      <span className="dash-num">{row.sentToday.count}</span>
                    ) : (
                      <span className="dash-dash" aria-label="Reporting period is not available">
                        {metricUnavailable}
                      </span>
                    ),
                  },
                }))}
              />
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}

function Kpi({
  label,
  value,
  detail,
  unavailableLabel,
  describedBy,
}: {
  label: string;
  value: string;
  detail?: string;
  unavailableLabel?: string;
  describedBy?: string;
}) {
  const unavailable = value === metricUnavailable;
  return (
    <article className="ui-fact">
      <p>{label}</p>
      <p
        className="ui-fact-value"
        aria-label={unavailable ? unavailableLabel : undefined}
        aria-describedby={unavailable ? describedBy : undefined}
      >
        {value}
      </p>
      {detail ? <p className="dash-reason">{detail}</p> : null}
    </article>
  );
}

function Amount({
  minor,
  currency,
  exponent,
  label,
  describedBy,
}: {
  minor: string | null;
  currency: string;
  exponent: number | null;
  label: string;
  describedBy?: string;
}) {
  if (minor == null) {
    return (
      <span className="dash-dash" aria-label={label} aria-describedby={describedBy}>
        {metricUnavailable}
      </span>
    );
  }
  return <span className="dash-num">{formatDashboardMoney(minor, currency, exponent)}</span>;
}

function ColumnHelp({ label, text }: { label: string; text: string }) {
  return (
    <span className="dash-col-label">
      {label}
      <details className="dash-help">
        <summary>Help</summary>
        <p>{text}</p>
      </details>
    </span>
  );
}

function Fact({ label, value, detail, prominent = false }: { label: string; value: string; detail: string; prominent?: boolean }) {
  return (
    <article className={prominent ? "ui-fact ui-fact-prominent" : "ui-fact"}>
      <p>{label}</p>
      <p className="ui-fact-value">{value}</p>
      <p className="dash-reason">{detail}</p>
    </article>
  );
}

function titleFor(permission: DashboardBody["permission"]): string {
  if (permission === "dashboard.main_agent_report") {
    return "Main-agent overview";
  }
  if (permission === "dashboard.branch_team_report") {
    return "Branch overview";
  }
  return "Operator overview";
}

function descriptionFor(
  body: DashboardBody,
  businessName: string,
  branchName: string,
): string {
  const when = refreshedLabel(body.reporting.asOf, body.reporting.timezone);
  const zone = body.reporting.timezoneConfigured && body.reporting.timezone ? body.reporting.timezone : "Not configured";
  const place =
    body.permission === "dashboard.main_agent_report"
      ? businessName
      : `${branchName}. ${businessName}`;
  return `${place}. ${body.reporting.currencyCode}. ${zone}. Last refreshed ${when}.`;
}

function displayRows(body: DashboardBody): DashboardRow[] {
  if (body.permission === "dashboard.operator_report") {
    return [];
  }
  if (body.permission === "dashboard.main_agent_report") {
    return body.rows.items.map((item) => ({
      id: item.subAgentId,
      name: item.name,
      code: item.code,
      status: item.status,
      assignedCapMinor: item.assignedCapMinor,
      available: item.availableToSend,
      sentToday: item.completedSends.today,
      sentMonth: item.completedSends.month,
    }));
  }
  return body.rows.items.map((item) => ({
    id: item.membershipId,
    name: item.displayName,
    code: "",
    status: item.accessStatus,
    assignedCapMinor: null,
    available: item.availableToSend,
    sentToday: item.completedSends.today,
    sentMonth: item.completedSends.month,
  }));
}

function columnsFor(permission: DashboardBody["permission"]) {
  const name = permission === "dashboard.main_agent_report" ? "Branch" : "Operator";
  const leading = [{ key: "name", header: name, priority: "primary" as const }];
  const status = [{ key: "status", header: "Status", priority: "secondary" as const }];
  const cap =
    permission === "dashboard.main_agent_report"
      ? [{ key: "cap", header: "Assigned cap", align: "end" as const, priority: "secondary" as const }]
      : [];
  return [
    ...leading,
    ...status,
    ...cap,
    { key: "available", header: "Available to send", align: "end" as const, priority: "primary" as const },
    { key: "today", header: "Sent today", align: "end" as const, priority: "primary" as const },
    { key: "month", header: "Sent this month", align: "end" as const, priority: "secondary" as const },
    { key: "count", header: "Transfers today", align: "end" as const, priority: "secondary" as const },
  ];
}

function cellsFor(row: DashboardRow, permission: DashboardBody["permission"], currency: string, exponent: number | null) {
  const amount = capacityText(row.available, currency, exponent);
  const reason = limitingReasonLabel(row.available.limitingReason);
  return {
    name: (
      <div>
        <strong>{row.name}</strong>
        {row.code ? <span className="dash-code">{row.code}</span> : null}
        <details className="dash-expand">
          <summary>More</summary>
          <p>Status: {statusLabel(row.status)}</p>
          {permission === "dashboard.main_agent_report" ? (
            <p>Assigned cap: {formatDashboardMoney(row.assignedCapMinor, currency, exponent)}</p>
          ) : null}
          <p>Sent this month: {principalText(row.sentMonth, currency, exponent)}</p>
          <p>Transfers today: {countText(row.sentToday)}</p>
        </details>
      </div>
    ),
    status: <StatusBadge tone={statusTone(row.status)}>{statusLabel(row.status)}</StatusBadge>,
    cap: formatDashboardMoney(row.assignedCapMinor, currency, exponent),
    available: (
      <span className="dash-available">
        <strong>{amount}</strong>
        <span className="dash-reason">{reason}</span>
      </span>
    ),
    today: principalText(row.sentToday, currency, exponent),
    month: principalText(row.sentMonth, currency, exponent),
    count: countText(row.sentToday),
  };
}

function statusLabel(value: string): string {
  const labels: Record<string, string> = {
    ACTIVE: "Active",
    SUSPENDED: "Suspended",
    DRAFT: "Draft",
    DISABLED: "Disabled",
    INVITED: "Invited",
  };
  return labels[value] ?? value;
}

async function readDashboard(token: string, membershipId: string): Promise<ApiResult<DashboardBody>> {
  let cursor = "";
  let combined: DashboardBody | null = null;
  const items: Array<BranchItem | OperatorItem> = [];
  for (let page = 0; page < 20; page += 1) {
    const query = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : "?limit=100";
    const result = await apiRequest<DashboardBody>(`/dashboard${query}`, token, {
      headers: { "x-membership-id": membershipId },
      cache: "no-store",
    });
    if (!result.ok) {
      return result;
    }
    if (result.data.permission === "dashboard.operator_report") {
      return result;
    }
    combined = combined ?? result.data;
    items.push(...result.data.rows.items);
    if (!result.data.rows.nextCursor) {
      return { ok: true, status: 200, data: withItems(result.data, items) };
    }
    cursor = result.data.rows.nextCursor;
  }
  return combined ? { ok: true, status: 200, data: withItems(combined, items) } : { ok: false, status: 0, error: "unavailable" };
}

function withItems(body: Exclude<DashboardBody, { permission: "dashboard.operator_report" }>, items: Array<BranchItem | OperatorItem>): DashboardBody {
  if (body.permission === "dashboard.main_agent_report") {
    return { ...body, rows: { ...body.rows, items: items as BranchItem[], nextCursor: null } };
  }
  return { ...body, rows: { ...body.rows, items: items as OperatorItem[], nextCursor: null } };
}
