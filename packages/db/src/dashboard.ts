import { dashboardPermission, type DashboardReportName } from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { queryFinance } from "./finance";

export type CapacityState = "available" | "zero" | "not_configured" | "suspended" | "disabled" | "inactive";

export type LimitingReason =
  | "main_funding"
  | "branch_headroom"
  | "operator_headroom"
  | "not_configured"
  | "suspended"
  | "disabled"
  | "inactive"
  | "transferred"
  | "zero_cap";

export type Capacity = {
  state: CapacityState;
  amountMinor: string | null;
  limitingReason: LimitingReason;
  basis: "total_debit";
  complianceIncluded: false;
};

export type OrganizationStatus = "DRAFT" | "ACTIVE" | "SUSPENDED";

type Counted = { count: number; principalMinor: string } | null;

type SendMetrics = {
  label: "Completed sends";
  principalExcludesFees: true;
  configured: boolean;
  today: Counted;
  month: Counted;
};

type ReversalMetrics = {
  principalExcludesFees: true;
  today: Counted;
  month: Counted;
};

type Summary = {
  completedSends: SendMetrics;
  reversals: ReversalMetrics;
  availableToSend: Capacity;
};

export type DashboardCursor = { sort: string; id: string };

export type DashboardRead = {
  appUserId: string;
  membershipId: string;
  report: DashboardReportName;
  limit: number;
  cursor?: DashboardCursor;
};

type BranchRow = {
  subAgentId: string;
  code: string;
  name: string;
  status: OrganizationStatus;
  assignedCapMinor: string | null;
  completedSends: SendMetrics;
  reversals: ReversalMetrics;
  availableToSend: Capacity;
};

type OperatorRow = {
  membershipId: string;
  displayName: string;
  accessStatus: "INVITED" | "ACTIVE" | "DISABLED";
  completedSends: SendMetrics;
  reversals: ReversalMetrics;
  availableToSend: Capacity;
};

type Page<T> = { items: T[]; limit: number; nextCursor: string | null };

export type DashboardBody =
  | {
      readOnly: true;
      permission: "dashboard.main_agent_report";
      membershipId: string;
      mainAgentId: string;
      subAgentId: null;
      reporting: Reporting;
      summary: Summary;
      pendingComplianceCount: number;
      rows: Page<BranchRow>;
    }
  | {
      readOnly: true;
      permission: "dashboard.branch_team_report";
      membershipId: string;
      mainAgentId: string;
      subAgentId: string;
      reporting: Reporting;
      summary: Summary;
      rows: Page<OperatorRow>;
    }
  | {
      readOnly: true;
      permission: "dashboard.operator_report";
      membershipId: string;
      mainAgentId: string;
      subAgentId: string;
      reporting: Reporting;
      summary: Summary;
      pendingReviewCount: number;
      openDraftId: string | null;
    };

type Reporting = {
  timezone: string | null;
  timezoneConfigured: boolean;
  currencyCode: string;
  currencyExponent: number | null;
  asOf: string;
  today: { start: string; end: string } | null;
  month: { start: string; end: string } | null;
};

export type DashboardResult = { status: "ok"; value: DashboardBody } | { status: "forbidden" } | { status: "invalid" };

export type DashboardRepository = {
  read(input: DashboardRead): Promise<DashboardResult>;
};

type ScopeRow = {
  role: string;
  main_agent_id: string;
  sub_agent_id: string;
  membership_deactivated: Date | null;
  user_disabled: Date | null;
  main_status: OrganizationStatus;
  main_deactivated: Date | null;
  compliance_timezone: string | null;
  branch_status: OrganizationStatus;
  branch_deactivated: Date | null;
};

type SnapshotRow = {
  currencyCode?: string;
  mainAvailableMinor?: string;
  branchCapMinor?: string | null;
  branchUsageMinor?: string | null;
  branchHoldsMinor?: string | null;
  operatorCapMinor?: string | null;
  operatorUsageMinor?: string | null;
  operatorHoldsMinor?: string | null;
};

type Window = {
  asOf: Date;
  todayStart: Date;
  todayEnd: Date;
  monthStart: Date;
  monthEnd: Date;
};

type Totals = {
  todayCount: string;
  todayPrincipal: string;
  monthCount: string;
  monthPrincipal: string;
};

const zeroTotals: Totals = {
  todayCount: "0",
  todayPrincipal: "0",
  monthCount: "0",
  monthPrincipal: "0",
};

export function encodeDashboardCursor(cursor: DashboardCursor): string {
  return Buffer.from(JSON.stringify({ s: cursor.sort, i: cursor.id }), "utf8").toString("base64url");
}

export function decodeDashboardCursor(value: string): DashboardCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { s?: unknown; i?: unknown };
    if (typeof parsed.s !== "string" || parsed.s.length < 1 || parsed.s.length > 200) {
      return null;
    }
    if (typeof parsed.i !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.i)) {
      return null;
    }
    return { sort: parsed.s, id: parsed.i };
  } catch {
    return null;
  }
}

export function mainSpendable(input: {
  status: OrganizationStatus;
  deactivated: boolean;
  mainAvailableMinor: bigint;
}): Capacity {
  const closed = closedOrganization(input.status, input.deactivated);
  if (closed) {
    return closed;
  }
  return openAmount(input.mainAvailableMinor < 0n ? 0n : input.mainAvailableMinor, "main_funding");
}

export function branchSpendable(input: {
  main: Capacity;
  status: OrganizationStatus;
  deactivated: boolean;
  capMinor: bigint | null;
  usageMinor: bigint;
  holdsMinor: bigint;
}): Capacity {
  if (input.main.state === "suspended" || input.main.state === "inactive") {
    return input.main;
  }
  const closed = closedOrganization(input.status, input.deactivated);
  if (closed) {
    return closed;
  }
  if (input.capMinor === null) {
    return blocked("not_configured", "not_configured");
  }
  if (input.capMinor === 0n) {
    return openAmount(0n, "zero_cap");
  }
  const headroomRaw = input.capMinor - input.usageMinor - input.holdsMinor;
  const headroom = headroomRaw < 0n ? 0n : headroomRaw;
  const mainAmount = BigInt(input.main.amountMinor ?? "0");
  if (mainAmount <= headroom) {
    return openAmount(mainAmount, "main_funding");
  }
  return openAmount(headroom, "branch_headroom");
}

export function operatorSpendable(input: {
  assignedHere: boolean;
  accessStatus: "INVITED" | "ACTIVE" | "DISABLED";
  userDisabled: boolean;
  membershipDeactivated: boolean;
  branch: Capacity;
  capMinor: bigint | null;
  usageMinor: bigint;
  holdsMinor: bigint;
}): Capacity {
  if (!input.assignedHere) {
    return blocked("inactive", "transferred");
  }
  if (input.accessStatus === "DISABLED" || input.userDisabled) {
    return blocked("disabled", "disabled");
  }
  if (input.accessStatus !== "ACTIVE" || input.membershipDeactivated) {
    return blocked("inactive", "inactive");
  }
  if (input.branch.state !== "available" && input.branch.state !== "zero") {
    return input.branch;
  }
  if (input.capMinor === null) {
    return input.branch;
  }
  if (input.capMinor === 0n) {
    return openAmount(0n, "zero_cap");
  }
  const headroomRaw = input.capMinor - input.usageMinor - input.holdsMinor;
  const headroom = headroomRaw < 0n ? 0n : headroomRaw;
  const branchAmount = BigInt(input.branch.amountMinor ?? "0");
  if (headroom < branchAmount) {
    return openAmount(headroom, "operator_headroom");
  }
  return input.branch;
}

export function createDashboard(prisma: PrismaClient): DashboardRepository {
  return {
    async read(input) {
      if (input.report === "operator") {
        return readOperatorReport(prisma, input);
      }
      const scope = await loadScope(prisma, input.appUserId, input.membershipId);
      if (!scope) {
        return { status: "forbidden" };
      }
      const allowed = dashboardPermission(scope.role);
      if (!allowed || allowed.report !== input.report || scope.membership_deactivated || scope.user_disabled || scope.main_deactivated) {
        return { status: "forbidden" };
      }
      const [snapshot, asOf, window] = await Promise.all([
        loadSnapshot(
          prisma,
          scope.main_agent_id,
          input.report === "main_agent" ? null : scope.sub_agent_id,
          null,
        ),
        readAsOf(prisma),
        scope.compliance_timezone ? readWindow(prisma, scope.compliance_timezone) : Promise.resolve(null),
      ]);
      if (!snapshot.currencyCode) {
        return { status: "invalid" };
      }
      const currency = snapshot.currencyCode.trim();
      const configured = window !== null;
      const main = mainSpendable({
        status: scope.main_status,
        deactivated: scope.main_deactivated !== null,
        mainAvailableMinor: big(snapshot.mainAvailableMinor),
      });
      const summaryPromise = configured && window
        ? loadSummary(
            prisma,
            scope.main_agent_id,
            currency,
            window,
            input.report === "main_agent" ? null : scope.sub_agent_id,
            null,
          )
        : Promise.resolve(new Map<string, Totals>());
      const exponentPromise = readExponent(prisma, currency);
      if (input.report === "branch_team") {
        const [exponent, summaryTotals, page] = await Promise.all([
          exponentPromise,
          summaryPromise,
          operatorPage(prisma, {
            mainAgentId: scope.main_agent_id,
            branchId: scope.sub_agent_id,
            currency,
            window,
            configured,
            main,
            branchStatus: scope.branch_status,
            branchDeactivated: scope.branch_deactivated !== null,
            limit: input.limit,
            cursor: input.cursor,
          }),
        ]);
        return {
          status: "ok",
          value: {
            ...reportBase(input.membershipId, scope, snapshot, main, input.report, configured, currency, exponent, asOf, window, summaryTotals),
            permission: "dashboard.branch_team_report",
            subAgentId: scope.sub_agent_id,
            rows: page,
          },
        };
      }
      const [exponent, summaryTotals, page, pendingComplianceCount] = await Promise.all([
        exponentPromise,
        summaryPromise,
        branchPage(prisma, {
          mainAgentId: scope.main_agent_id,
          currency,
          window,
          configured,
          main,
          limit: input.limit,
          cursor: input.cursor,
        }),
        countPendingCompliance(prisma, scope.main_agent_id, currency),
      ]);
      return {
        status: "ok",
        value: {
          ...reportBase(input.membershipId, scope, snapshot, main, input.report, configured, currency, exponent, asOf, window, summaryTotals),
          permission: "dashboard.main_agent_report",
          subAgentId: null,
          pendingComplianceCount,
          rows: page,
        },
      };
    },
  };
}

function reportBase(
  membershipId: string,
  scope: ScopeRow,
  snapshot: SnapshotRow,
  main: Capacity,
  report: DashboardReportName,
  configured: boolean,
  currency: string,
  exponent: number | null,
  asOf: Date,
  window: Window | null,
  summaryTotals: Map<string, Totals>,
) {
  return {
    readOnly: true as const,
    membershipId,
    mainAgentId: scope.main_agent_id,
    reporting: reportingFrom(scope.compliance_timezone, configured, currency, exponent, asOf, window),
    summary: {
      completedSends: metrics(summaryTotals.get("SEND"), configured),
      reversals: reversalMetrics(summaryTotals.get("REVERSAL"), configured),
      availableToSend: summaryCapacity(report, scope, snapshot, main),
    },
  };
}

function summaryCapacity(
  report: DashboardReportName,
  scope: ScopeRow,
  snapshot: SnapshotRow,
  main: Capacity,
): Capacity {
  if (report === "main_agent") {
    return main;
  }
  const branch = branchSpendable({
    main,
    status: scope.branch_status,
    deactivated: scope.branch_deactivated !== null,
    capMinor: optionalBig(snapshot.branchCapMinor),
    usageMinor: big(snapshot.branchUsageMinor),
    holdsMinor: big(snapshot.branchHoldsMinor),
  });
  if (report === "branch_team") {
    return branch;
  }
  return operatorSpendable({
    assignedHere: true,
    accessStatus: "ACTIVE",
    userDisabled: false,
    membershipDeactivated: false,
    branch,
    capMinor: optionalBig(snapshot.operatorCapMinor),
    usageMinor: big(snapshot.operatorUsageMinor),
    holdsMinor: big(snapshot.operatorHoldsMinor),
  });
}

function blocked(state: CapacityState, limitingReason: LimitingReason): Capacity {
  return { state, amountMinor: null, limitingReason, basis: "total_debit", complianceIncluded: false };
}

function openAmount(amount: bigint, limitingReason: LimitingReason): Capacity {
  const clamped = amount < 0n ? 0n : amount;
  return {
    state: clamped === 0n ? "zero" : "available",
    amountMinor: clamped.toString(),
    limitingReason,
    basis: "total_debit",
    complianceIncluded: false,
  };
}

function closedOrganization(status: OrganizationStatus, deactivated: boolean): Capacity | null {
  if (status === "SUSPENDED") {
    return blocked("suspended", "suspended");
  }
  if (status === "DRAFT" || status !== "ACTIVE" || deactivated) {
    return blocked("inactive", "inactive");
  }
  return null;
}

function metrics(totals: Totals | undefined, configured: boolean): SendMetrics {
  return {
    label: "Completed sends",
    principalExcludesFees: true,
    configured,
    today: configured ? counted(totals, "today") : null,
    month: configured ? counted(totals, "month") : null,
  };
}

function reversalMetrics(totals: Totals | undefined, configured: boolean): ReversalMetrics {
  return {
    principalExcludesFees: true,
    today: configured ? counted(totals, "today") : null,
    month: configured ? counted(totals, "month") : null,
  };
}

function counted(totals: Totals | undefined, period: "today" | "month"): { count: number; principalMinor: string } {
  const source = totals ?? zeroTotals;
  return period === "today"
    ? { count: Number(source.todayCount), principalMinor: source.todayPrincipal }
    : { count: Number(source.monthCount), principalMinor: source.monthPrincipal };
}

function big(value: string | null | undefined): bigint {
  if (value == null || value === "") {
    return 0n;
  }
  return BigInt(value);
}

function optionalBig(value: string | null | undefined): bigint | null {
  if (value == null || value === "") {
    return null;
  }
  return BigInt(value);
}

function sameId(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function reportingFrom(
  timezone: string | null,
  configured: boolean,
  currencyCode: string,
  currencyExponent: number | null,
  asOf: Date,
  window: Window | null,
): Reporting {
  return {
    timezone: configured ? timezone : null,
    timezoneConfigured: configured,
    currencyCode,
    currencyExponent,
    asOf: iso(asOf),
    today: window ? { start: iso(window.todayStart), end: iso(window.todayEnd) } : null,
    month: window ? { start: iso(window.monthStart), end: iso(window.monthEnd) } : null,
  };
}

async function readOperatorReport(prisma: PrismaClient, input: DashboardRead): Promise<DashboardResult> {
  const bundle = await loadOperatorBundle(prisma, input.appUserId, input.membershipId);
  if (!bundle) {
    return { status: "forbidden" };
  }
  const scope = bundle.scope;
  const allowed = dashboardPermission(scope.role);
  if (!allowed || allowed.report !== "operator" || scope.membership_deactivated || scope.user_disabled || scope.main_deactivated) {
    return { status: "forbidden" };
  }
  if (!bundle.snapshot.currencyCode) {
    return { status: "invalid" };
  }
  const currency = bundle.snapshot.currencyCode.trim();
  const configured = bundle.window !== null;
  const main = mainSpendable({
    status: scope.main_status,
    deactivated: scope.main_deactivated !== null,
    mainAvailableMinor: big(bundle.snapshot.mainAvailableMinor),
  });
  return {
    status: "ok",
    value: {
      ...reportBase(
        input.membershipId,
        scope,
        bundle.snapshot,
        main,
        "operator",
        configured,
        currency,
        bundle.exponent,
        bundle.asOf,
        bundle.window,
        bundle.summaryTotals,
      ),
      permission: "dashboard.operator_report",
      subAgentId: scope.sub_agent_id,
      pendingReviewCount: bundle.pendingReviewCount,
      openDraftId: bundle.openDraftId,
    },
  };
}

type OperatorBundle = {
  scope: ScopeRow;
  snapshot: SnapshotRow;
  asOf: Date;
  window: Window | null;
  exponent: number | null;
  summaryTotals: Map<string, Totals>;
  pendingReviewCount: number;
  openDraftId: string | null;
};

type OperatorBundleRow = {
  role: string;
  main_agent_id: string;
  sub_agent_id: string;
  membership_deactivated: Date | null;
  user_disabled: Date | null;
  main_status: OrganizationStatus;
  main_deactivated: Date | null;
  compliance_timezone: string | null;
  branch_status: OrganizationStatus;
  branch_deactivated: Date | null;
  snapshot: SnapshotRow | string | null;
  as_of: Date;
  tz_ok: boolean;
  today_start: Date | null;
  today_end: Date | null;
  month_start: Date | null;
  month_end: Date | null;
  exponent: number | string | null;
  pending_count: string | null;
  open_draft_id: string | null;
  kind: string | null;
  today_count: string | null;
  today_principal: string | null;
  month_count: string | null;
  month_principal: string | null;
};

async function loadOperatorBundle(
  prisma: PrismaClient,
  appUserId: string,
  membershipId: string,
): Promise<OperatorBundle | null> {
  // One round trip. The previous operator dashboard waited on scope, then the
  // funding snapshot, then the counts, and each of those waited on Supabase.
  const rows = await prisma.$queryRaw<OperatorBundleRow[]>`
    WITH scope AS (
      SELECT m.role::text AS role,
             m.main_agent_id,
             m.sub_agent_id,
             m.deactivated_at AS membership_deactivated,
             u.disabled_at AS user_disabled,
             ma.status::text AS main_status,
             ma.deactivated_at AS main_deactivated,
             ma.compliance_timezone,
             sa.status::text AS branch_status,
             sa.deactivated_at AS branch_deactivated,
             (
               m.role::text = 'OPERATOR'
               AND m.deactivated_at IS NULL
               AND u.disabled_at IS NULL
               AND ma.deactivated_at IS NULL
             ) AS open_report
      FROM app.memberships m
      JOIN app.app_users u ON u.id = m.app_user_id
      JOIN app.main_agents ma ON ma.id = m.main_agent_id
      JOIN app.sub_agents sa ON sa.id = m.sub_agent_id AND sa.main_agent_id = m.main_agent_id
      WHERE m.id = ${membershipId}::uuid
        AND m.app_user_id = ${appUserId}::uuid
    ),
    timed AS (
      SELECT clock_timestamp() AS as_of,
             s.compliance_timezone AS tz,
             s.compliance_timezone IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM pg_timezone_names n WHERE n.name = s.compliance_timezone
               ) AS tz_ok
      FROM scope s
    ),
    bounds AS (
      SELECT t.as_of,
             t.tz_ok,
             CASE WHEN t.tz_ok THEN (date_trunc('day', timezone(t.tz, t.as_of)) AT TIME ZONE t.tz) END AS today_start,
             CASE WHEN t.tz_ok THEN ((date_trunc('day', timezone(t.tz, t.as_of)) + interval '1 day') AT TIME ZONE t.tz) END AS today_end,
             CASE WHEN t.tz_ok THEN (date_trunc('month', timezone(t.tz, t.as_of)) AT TIME ZONE t.tz) END AS month_start,
             CASE WHEN t.tz_ok THEN ((date_trunc('month', timezone(t.tz, t.as_of)) + interval '1 month') AT TIME ZONE t.tz) END AS month_end
      FROM timed t
    ),
    snap AS (
      SELECT CASE
               WHEN s.open_report THEN app.finance_snapshot(s.main_agent_id, s.sub_agent_id, ${membershipId}::uuid)
               ELSE NULL
             END AS result
      FROM scope s
    )
    SELECT s.role,
           s.main_agent_id::text AS main_agent_id,
           s.sub_agent_id::text AS sub_agent_id,
           s.membership_deactivated,
           s.user_disabled,
           s.main_status,
           s.main_deactivated,
           s.compliance_timezone,
           s.branch_status,
           s.branch_deactivated,
           snap.result AS snapshot,
           b.as_of,
           b.tz_ok,
           b.today_start,
           b.today_end,
           b.month_start,
           b.month_end,
           CASE
             WHEN snap.result IS NULL THEN NULL
             ELSE (
               SELECT c.minor_unit_exponent
               FROM app.currencies c
               WHERE c.code = btrim(snap.result->>'currencyCode')
             )
           END AS exponent,
           CASE
             WHEN snap.result IS NULL THEN NULL
             ELSE (
               SELECT COUNT(*)::text
               FROM app.remittances r
               JOIN app.remittance_agent_participations p
                 ON p.remittance_id = r.id
                AND p.main_agent_id = r.main_agent_id
                AND p.side = 'SEND'
                AND p.membership_id = ${membershipId}::uuid
               WHERE r.status = 'PENDING_COMPLIANCE'
                 AND btrim(r.currency_code) = btrim(snap.result->>'currencyCode')
             )
           END AS pending_count,
           CASE
             WHEN NOT s.open_report THEN NULL
             ELSE (
               SELECT r.id::text
               FROM app.remittances r
               WHERE r.main_agent_id = s.main_agent_id
                 AND r.actor_user_id = ${appUserId}::uuid
                 AND r.status = 'DRAFT'
               ORDER BY r.updated_at DESC
               LIMIT 1
             )
           END AS open_draft_id,
           g.kind,
           g.today_count,
           g.today_principal,
           g.month_count,
           g.month_principal
    FROM scope s
    CROSS JOIN bounds b
    CROSS JOIN snap
    LEFT JOIN LATERAL (
      SELECT f.kind::text AS kind,
             COUNT(*) FILTER (WHERE e.recorded_at >= b.today_start AND e.recorded_at < b.today_end)::text AS today_count,
             COALESCE(SUM(f.principal_minor) FILTER (WHERE e.recorded_at >= b.today_start AND e.recorded_at < b.today_end), 0)::bigint::text AS today_principal,
             COUNT(*)::text AS month_count,
             COALESCE(SUM(f.principal_minor), 0)::bigint::text AS month_principal
      FROM app.completed_send_facts f
      JOIN app.audit_events e ON e.id = f.audit_event_id
      WHERE snap.result IS NOT NULL
        AND b.tz_ok
        AND f.main_agent_id = s.main_agent_id
        AND btrim(f.currency_code) = btrim(snap.result->>'currencyCode')
        AND e.recorded_at >= b.month_start
        AND e.recorded_at < b.month_end
        AND f.sub_agent_id = s.sub_agent_id
        AND f.membership_id = ${membershipId}::uuid
      GROUP BY f.kind
    ) g ON true
  `;
  const row = rows[0];
  if (!row) {
    return null;
  }
  const window = row.tz_ok && row.today_start && row.today_end && row.month_start && row.month_end
    ? {
        asOf: row.as_of,
        todayStart: row.today_start,
        todayEnd: row.today_end,
        monthStart: row.month_start,
        monthEnd: row.month_end,
      }
    : null;
  return {
    scope: {
      role: row.role,
      main_agent_id: row.main_agent_id,
      sub_agent_id: row.sub_agent_id,
      membership_deactivated: row.membership_deactivated,
      user_disabled: row.user_disabled,
      main_status: row.main_status,
      main_deactivated: row.main_deactivated,
      compliance_timezone: row.compliance_timezone,
      branch_status: row.branch_status,
      branch_deactivated: row.branch_deactivated,
    },
    snapshot: snapshotFrom(row.snapshot),
    asOf: row.as_of,
    window,
    exponent: exponentFrom(row.exponent),
    summaryTotals: totalsByKind(
      rows.flatMap((item) => {
        if (!item.kind || item.today_count == null || item.today_principal == null || item.month_count == null || item.month_principal == null) {
          return [];
        }
        return [{
          kind: item.kind,
          today_count: item.today_count,
          today_principal: item.today_principal,
          month_count: item.month_count,
          month_principal: item.month_principal,
        }];
      }),
    ),
    pendingReviewCount: Number(row.pending_count ?? "0"),
    openDraftId: row.open_draft_id,
  };
}

function snapshotFrom(value: OperatorBundleRow["snapshot"]): SnapshotRow {
  if (value == null) {
    return {};
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as SnapshotRow;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return value;
}

function exponentFrom(value: number | string | null): number | null {
  if (value == null || value === "") {
    return null;
  }
  const exponent = Number(value);
  return Number.isInteger(exponent) && exponent >= 0 && exponent <= 6 ? exponent : null;
}

async function loadScope(prisma: PrismaClient, appUserId: string, membershipId: string): Promise<ScopeRow | null> {
  const rows = await prisma.$queryRaw<ScopeRow[]>`
    SELECT m.role::text AS role,
           m.main_agent_id::text AS main_agent_id,
           m.sub_agent_id::text AS sub_agent_id,
           m.deactivated_at AS membership_deactivated,
           u.disabled_at AS user_disabled,
           ma.status::text AS main_status,
           ma.deactivated_at AS main_deactivated,
           ma.compliance_timezone,
           sa.status::text AS branch_status,
           sa.deactivated_at AS branch_deactivated
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    JOIN app.main_agents ma ON ma.id = m.main_agent_id
    JOIN app.sub_agents sa ON sa.id = m.sub_agent_id AND sa.main_agent_id = m.main_agent_id
    WHERE m.id = ${membershipId}::uuid
      AND m.app_user_id = ${appUserId}::uuid
  `;
  return rows[0] ?? null;
}

async function loadSnapshot(
  prisma: PrismaClient,
  mainAgentId: string,
  subAgentId: string | null,
  membershipId: string | null,
): Promise<SnapshotRow> {
  const result = await queryFinance<SnapshotRow>(
    prisma,
    Prisma.sql`SELECT app.finance_snapshot(
      ${mainAgentId}::uuid,
      ${subAgentId}::uuid,
      ${membershipId}::uuid
    ) AS result`,
  );
  return result.status === "ok" ? result.value : {};
}

async function readExponent(prisma: PrismaClient, currency: string): Promise<number | null> {
  const rows = await prisma.$queryRaw<Array<{ exponent: number | string | null }>>`
    SELECT minor_unit_exponent AS exponent
    FROM app.currencies
    WHERE code = ${currency}
  `;
  const value = rows[0]?.exponent;
  if (value == null || value === "") {
    return null;
  }
  const exponent = Number(value);
  return Number.isInteger(exponent) && exponent >= 0 && exponent <= 6 ? exponent : null;
}

async function countPendingCompliance(prisma: PrismaClient, mainAgentId: string, currency: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: string }>>`
    SELECT COUNT(*)::text AS count
    FROM app.remittances
    WHERE main_agent_id = ${mainAgentId}::uuid
      AND status = 'PENDING_COMPLIANCE'
      AND btrim(currency_code) = ${currency}
  `;
  return Number(rows[0]?.count ?? "0");
}

async function readAsOf(prisma: PrismaClient): Promise<Date> {
  const rows = await prisma.$queryRaw<Array<{ as_of: Date }>>`SELECT clock_timestamp() AS as_of`;
  return rows[0]?.as_of ?? new Date();
}

async function readWindow(prisma: PrismaClient, timezone: string): Promise<Window | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{
      as_of: Date;
      today_start: Date;
      today_end: Date;
      month_start: Date;
      month_end: Date;
    }>>`
      SELECT clock_timestamp() AS as_of,
             (date_trunc('day', timezone(${timezone}, clock_timestamp())) AT TIME ZONE ${timezone}) AS today_start,
             ((date_trunc('day', timezone(${timezone}, clock_timestamp())) + interval '1 day') AT TIME ZONE ${timezone}) AS today_end,
             (date_trunc('month', timezone(${timezone}, clock_timestamp())) AT TIME ZONE ${timezone}) AS month_start,
             ((date_trunc('month', timezone(${timezone}, clock_timestamp())) + interval '1 month') AT TIME ZONE ${timezone}) AS month_end
    `;
    const row = rows[0];
    if (!row) {
      return null;
    }
    return {
      asOf: row.as_of,
      todayStart: row.today_start,
      todayEnd: row.today_end,
      monthStart: row.month_start,
      monthEnd: row.month_end,
    };
  } catch {
    return null;
  }
}

async function loadSummary(
  prisma: PrismaClient,
  mainAgentId: string,
  currency: string,
  window: Window,
  subAgentId: string | null,
  membershipId: string | null,
): Promise<Map<string, Totals>> {
  const rows = await prisma.$queryRaw<Array<{
    kind: string;
    today_count: string;
    today_principal: string;
    month_count: string;
    month_principal: string;
  }>>`
    SELECT f.kind,
           COUNT(*) FILTER (WHERE e.recorded_at >= ${window.todayStart} AND e.recorded_at < ${window.todayEnd})::text AS today_count,
           COALESCE(SUM(f.principal_minor) FILTER (WHERE e.recorded_at >= ${window.todayStart} AND e.recorded_at < ${window.todayEnd}), 0)::bigint::text AS today_principal,
           COUNT(*)::text AS month_count,
           COALESCE(SUM(f.principal_minor), 0)::bigint::text AS month_principal
    FROM app.completed_send_facts f
    JOIN app.audit_events e ON e.id = f.audit_event_id
    WHERE f.main_agent_id = ${mainAgentId}::uuid
      AND btrim(f.currency_code) = ${currency}
      AND e.recorded_at >= ${window.monthStart}
      AND e.recorded_at < ${window.monthEnd}
      AND (${subAgentId}::uuid IS NULL OR f.sub_agent_id = ${subAgentId}::uuid)
      AND (${membershipId}::uuid IS NULL OR f.membership_id = ${membershipId}::uuid)
    GROUP BY f.kind
  `;
  return totalsByKind(rows);
}

async function loadScopedTotals(
  prisma: PrismaClient,
  mainAgentId: string,
  currency: string,
  window: Window,
  column: "sub_agent_id" | "membership_id",
  ids: string[],
  branchId: string | null,
): Promise<Map<string, Map<string, Totals>>> {
  const grouped = new Map<string, Map<string, Totals>>();
  if (ids.length === 0) {
    return grouped;
  }
  const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
  const scope = column === "sub_agent_id"
    ? Prisma.sql`f.sub_agent_id::text`
    : Prisma.sql`f.membership_id::text`;
  const filter = column === "sub_agent_id"
    ? Prisma.sql`f.sub_agent_id IN (${idList})`
    : Prisma.sql`f.membership_id IN (${idList}) AND f.sub_agent_id = ${branchId}::uuid`;
  const rows = await prisma.$queryRaw<Array<{
    scope_id: string;
    kind: string;
    today_count: string;
    today_principal: string;
    month_count: string;
    month_principal: string;
  }>>`
    SELECT ${scope} AS scope_id,
           f.kind,
           COUNT(*) FILTER (WHERE e.recorded_at >= ${window.todayStart} AND e.recorded_at < ${window.todayEnd})::text AS today_count,
           COALESCE(SUM(f.principal_minor) FILTER (WHERE e.recorded_at >= ${window.todayStart} AND e.recorded_at < ${window.todayEnd}), 0)::bigint::text AS today_principal,
           COUNT(*)::text AS month_count,
           COALESCE(SUM(f.principal_minor), 0)::bigint::text AS month_principal
    FROM app.completed_send_facts f
    JOIN app.audit_events e ON e.id = f.audit_event_id
    WHERE f.main_agent_id = ${mainAgentId}::uuid
      AND btrim(f.currency_code) = ${currency}
      AND e.recorded_at >= ${window.monthStart}
      AND e.recorded_at < ${window.monthEnd}
      AND ${filter}
    GROUP BY 1, f.kind
  `;
  for (const row of rows) {
    const bucket = grouped.get(row.scope_id.toLowerCase()) ?? new Map<string, Totals>();
    bucket.set(row.kind, {
      todayCount: row.today_count,
      todayPrincipal: row.today_principal,
      monthCount: row.month_count,
      monthPrincipal: row.month_principal,
    });
    grouped.set(row.scope_id.toLowerCase(), bucket);
  }
  return grouped;
}

function totalsByKind(rows: Array<{ kind: string; today_count: string; today_principal: string; month_count: string; month_principal: string }>): Map<string, Totals> {
  const totals = new Map<string, Totals>();
  for (const row of rows) {
    totals.set(row.kind, {
      todayCount: row.today_count,
      todayPrincipal: row.today_principal,
      monthCount: row.month_count,
      monthPrincipal: row.month_principal,
    });
  }
  return totals;
}

async function branchPage(
  prisma: PrismaClient,
  input: {
    mainAgentId: string;
    currency: string;
    window: Window | null;
    configured: boolean;
    main: Capacity;
    limit: number;
    cursor?: DashboardCursor;
  },
): Promise<Page<BranchRow>> {
  const cursorSql = input.cursor
    ? Prisma.sql`AND (s.code, s.id) > (${input.cursor.sort}, ${input.cursor.id}::uuid)`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{ id: string; code: string; name: string; status: OrganizationStatus; deactivated_at: Date | null }>>`
    SELECT s.id::text AS id, s.code, s.name, s.status::text AS status, s.deactivated_at
    FROM app.sub_agents s
    WHERE s.main_agent_id = ${input.mainAgentId}::uuid
      ${cursorSql}
    ORDER BY s.code, s.id
    LIMIT ${input.limit + 1}
  `;
  const pageRows = rows.slice(0, input.limit);
  const ids = pageRows.map((row) => row.id);
  const funding = await branchFunding(prisma, input.mainAgentId, input.currency, ids);
  const metricsByBranch = input.window
    ? await loadScopedTotals(prisma, input.mainAgentId, input.currency, input.window, "sub_agent_id", ids, null)
    : new Map<string, Map<string, Totals>>();
  const items = pageRows.map((row) => {
    const room = funding.get(row.id.toLowerCase());
    const sends = metricsByBranch.get(row.id.toLowerCase());
    return {
      subAgentId: row.id,
      code: row.code,
      name: row.name,
      status: row.status,
      assignedCapMinor: room?.cap == null ? null : room.cap.toString(),
      completedSends: metrics(sends?.get("SEND"), input.configured),
      reversals: reversalMetrics(sends?.get("REVERSAL"), input.configured),
      availableToSend: branchSpendable({
        main: input.main,
        status: row.status,
        deactivated: row.deactivated_at !== null,
        capMinor: room?.cap ?? null,
        usageMinor: room?.usage ?? 0n,
        holdsMinor: room?.holds ?? 0n,
      }),
    };
  });
  const last = items[items.length - 1];
  return {
    items,
    limit: input.limit,
    nextCursor: rows.length > input.limit && last ? encodeDashboardCursor({ sort: last.code, id: last.subAgentId }) : null,
  };
}

async function operatorPage(
  prisma: PrismaClient,
  input: {
    mainAgentId: string;
    branchId: string;
    currency: string;
    window: Window | null;
    configured: boolean;
    main: Capacity;
    branchStatus: OrganizationStatus;
    branchDeactivated: boolean;
    limit: number;
    cursor?: DashboardCursor;
  },
): Promise<Page<OperatorRow>> {
  const branchRoom = await branchFunding(prisma, input.mainAgentId, input.currency, [input.branchId]);
  const room = branchRoom.get(input.branchId.toLowerCase());
  const branch = branchSpendable({
    main: input.main,
    status: input.branchStatus,
    deactivated: input.branchDeactivated,
    capMinor: room?.cap ?? null,
    usageMinor: room?.usage ?? 0n,
    holdsMinor: room?.holds ?? 0n,
  });
  const cursorSql = input.cursor
    ? Prisma.sql`WHERE (display_name, membership_id) > (${input.cursor.sort}, ${input.cursor.id}::uuid)`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{
    membership_id: string;
    display_name: string;
    access_status: "INVITED" | "ACTIVE" | "DISABLED";
    sub_agent_id: string;
    user_disabled: Date | null;
    membership_deactivated: Date | null;
  }>>`
    WITH roster AS (
      SELECT m.id AS membership_id,
             u.display_name,
             m.access_status::text AS access_status,
             m.sub_agent_id,
             u.disabled_at AS user_disabled,
             m.deactivated_at AS membership_deactivated
      FROM app.memberships m
      JOIN app.app_users u ON u.id = m.app_user_id
      WHERE m.main_agent_id = ${input.mainAgentId}::uuid
        AND m.sub_agent_id = ${input.branchId}::uuid
        AND m.role = 'OPERATOR'
      UNION
      SELECT m.id, u.display_name, m.access_status::text, m.sub_agent_id, u.disabled_at, m.deactivated_at
      FROM app.completed_send_facts f
      JOIN app.memberships m ON m.id = f.membership_id
      JOIN app.app_users u ON u.id = m.app_user_id
      WHERE f.main_agent_id = ${input.mainAgentId}::uuid
        AND f.sub_agent_id = ${input.branchId}::uuid
        AND f.kind = 'SEND'
        AND m.sub_agent_id IS DISTINCT FROM ${input.branchId}::uuid
    )
    SELECT membership_id::text AS membership_id,
           display_name,
           access_status,
           sub_agent_id::text AS sub_agent_id,
           user_disabled,
           membership_deactivated
    FROM roster
    ${cursorSql}
    ORDER BY display_name, membership_id
    LIMIT ${input.limit + 1}
  `;
  const pageRows = rows.slice(0, input.limit);
  const ids = pageRows.map((row) => row.membership_id);
  const caps = await operatorFunding(prisma, input.mainAgentId, input.currency, ids);
  const sendsByMember = input.window
    ? await loadScopedTotals(prisma, input.mainAgentId, input.currency, input.window, "membership_id", ids, input.branchId)
    : new Map<string, Map<string, Totals>>();
  const items = pageRows.map((row) => {
    const cap = caps.get(row.membership_id.toLowerCase());
    const sends = sendsByMember.get(row.membership_id.toLowerCase());
    return {
      membershipId: row.membership_id,
      displayName: row.display_name,
      accessStatus: row.access_status,
      completedSends: metrics(sends?.get("SEND"), input.configured),
      reversals: reversalMetrics(sends?.get("REVERSAL"), input.configured),
      availableToSend: operatorSpendable({
        assignedHere: sameId(row.sub_agent_id, input.branchId),
        accessStatus: row.access_status,
        userDisabled: row.user_disabled !== null,
        membershipDeactivated: row.membership_deactivated !== null,
        branch,
        capMinor: cap?.cap ?? null,
        usageMinor: cap?.usage ?? 0n,
        holdsMinor: cap?.holds ?? 0n,
      }),
    };
  });
  const last = items[items.length - 1];
  return {
    items,
    limit: input.limit,
    nextCursor: rows.length > input.limit && last ? encodeDashboardCursor({ sort: last.displayName, id: last.membershipId }) : null,
  };
}

type Room = { cap: bigint | null; usage: bigint; holds: bigint };

async function branchFunding(prisma: PrismaClient, mainAgentId: string, currency: string, ids: string[]): Promise<Map<string, Room>> {
  const rooms = new Map<string, Room>();
  if (ids.length === 0) {
    return rooms;
  }
  const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await prisma.$queryRaw<Array<{ id: string; cap_minor: string | null; usage_minor: string; holds_minor: string }>>`
    SELECT s.id::text AS id,
           lim.cap_minor::text AS cap_minor,
           app.finance_usage(${mainAgentId}::uuid, ${currency}::char(3), s.id, NULL::uuid)::text AS usage_minor,
           app.finance_holds(${mainAgentId}::uuid, ${currency}::char(3), s.id, NULL::uuid)::text AS holds_minor
    FROM app.sub_agents s
    LEFT JOIN app.sub_agent_limits lim
      ON lim.sub_agent_id = s.id AND lim.currency_code = ${currency}::char(3)
    WHERE s.id IN (${idList})
  `;
  for (const row of rows) {
    rooms.set(row.id.toLowerCase(), {
      cap: optionalBig(row.cap_minor),
      usage: big(row.usage_minor),
      holds: big(row.holds_minor),
    });
  }
  return rooms;
}

async function operatorFunding(prisma: PrismaClient, mainAgentId: string, currency: string, ids: string[]): Promise<Map<string, Room>> {
  const rooms = new Map<string, Room>();
  if (ids.length === 0) {
    return rooms;
  }
  const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await prisma.$queryRaw<Array<{ id: string; cap_minor: string | null; usage_minor: string; holds_minor: string }>>`
    SELECT m.id::text AS id,
           lim.cap_minor::text AS cap_minor,
           app.finance_usage(${mainAgentId}::uuid, ${currency}::char(3), NULL::uuid, m.id)::text AS usage_minor,
           app.finance_holds(${mainAgentId}::uuid, ${currency}::char(3), NULL::uuid, m.id)::text AS holds_minor
    FROM app.memberships m
    LEFT JOIN app.operator_limits lim
      ON lim.membership_id = m.id AND lim.currency_code = ${currency}::char(3)
    WHERE m.id IN (${idList})
  `;
  for (const row of rows) {
    rooms.set(row.id.toLowerCase(), {
      cap: optionalBig(row.cap_minor),
      usage: big(row.usage_minor),
      holds: big(row.holds_minor),
    });
  }
  return rooms;
}
