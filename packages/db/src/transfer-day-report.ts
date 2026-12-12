import type { PrismaClient } from "./generated/prisma/client";

export type DayReportRow = {
  id: string;
  transferReference: string;
  sentAt: string;
  senderName: string;
  receiverName: string;
  destinationCountry: string | null;
  destinationCountryName: string | null;
  destinationCity: string | null;
  purposeLabel: string | null;
  sourceAmountMinor: string;
  feeMinor: string;
  totalMinor: string;
  currencyCode: string;
  status: string;
  reviewNotice?: string | null;
};

export type DayReportTotals = {
  count: number;
  principalMinor: string;
  feeMinor: string;
  totalMinor: string;
  currencyCode: string;
};

export type TransferDayReport = {
  operatorName: string;
  businessName: string;
  branchName: string;
  timezone: string | null;
  timezoneConfigured: boolean;
  dateLabel: string | null;
  period: { start: string; end: string } | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  rows: DayReportRow[];
  totals: DayReportTotals | null;
};

export type TransferDayReportResult =
  | { status: "ok"; value: TransferDayReport }
  | { status: "forbidden" };

export type TransferDayReportRepository = {
  read(input: { appUserId: string; membershipId: string }): Promise<TransferDayReportResult>;
  readUnpaid(input: { appUserId: string; membershipId: string }): Promise<TransferDayReportResult>;
};

type ScopeRow = {
  role: string;
  operator_name: string;
  business_name: string;
  branch_name: string;
  compliance_timezone: string | null;
  currency_code: string | null;
  currency_exponent: number | string | null;
};

type WindowRow = {
  today_start: Date;
  today_end: Date;
};

type TransferRow = {
  id: string;
  transfer_reference: string;
  sent_at: Date;
  sender_name: string | null;
  receiver_name: string | null;
  destination_country: string | null;
  destination_country_name: string | null;
  destination_city: string | null;
  purpose_label: string | null;
  source_amount_minor: string;
  fee_minor: string;
  total_minor: string;
  currency_code: string;
  status: string;
  review_notice?: string | null;
};

export function partyLabel(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : "Name unavailable";
}

export function dayLabel(start: Date | string, timezone: string): string {
  const date = start instanceof Date ? start : new Date(start);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: timezone,
    }).format(date);
  } catch {
    return Number.isNaN(date.getTime()) ? "Unknown" : date.toISOString().slice(0, 10);
  }
}

const releasedFunds = new Set(["CANCELLED", "FAILED"]);
const unpaidSends = new Set(["PAYOUT_PENDING", "PENDING_COMPLIANCE"]);

/** A send the receiver has not been paid. */
export function isUnpaidSend(status: string): boolean {
  return unpaidSends.has(status);
}

/** A cancelled or failed transfer released its hold, so it does not count in the day's funds. */
export function holdsDayFunds(status: string): boolean {
  return !releasedFunds.has(status);
}

export function dayReportTotals(rows: readonly DayReportRow[], currencyCode: string | null): DayReportTotals | null {
  const counted = rows.filter((row) => holdsDayFunds(row.status));
  const currency = currencyCode ?? (counted.length > 0 ? counted[0]?.currencyCode ?? null : null);
  if (!currency) {
    return null;
  }
  if (counted.some((row) => row.currencyCode !== currency)) {
    return null;
  }
  let principal = 0n;
  let fee = 0n;
  let total = 0n;
  for (const row of counted) {
    principal += BigInt(row.sourceAmountMinor);
    fee += BigInt(row.feeMinor);
    total += BigInt(row.totalMinor);
  }
  return {
    count: counted.length,
    principalMinor: principal.toString(),
    feeMinor: fee.toString(),
    totalMinor: total.toString(),
    currencyCode: currency,
  };
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function exponentOf(value: number | string | null): number | null {
  if (value == null || value === "") {
    return null;
  }
  const exponent = Number(value);
  return Number.isInteger(exponent) && exponent >= 0 && exponent <= 6 ? exponent : null;
}

function blankReport(scope: ScopeRow): TransferDayReport {
  return {
    operatorName: scope.operator_name,
    businessName: scope.business_name,
    branchName: scope.branch_name,
    timezone: null,
    timezoneConfigured: false,
    dateLabel: null,
    period: null,
    currencyCode: scope.currency_code,
    currencyExponent: exponentOf(scope.currency_exponent),
    rows: [],
    totals: null,
  };
}

async function readOperatorScope(
  prisma: PrismaClient,
  input: { appUserId: string; membershipId: string },
): Promise<ScopeRow | null> {
  const scopeRows = await prisma.$queryRaw<ScopeRow[]>`
    SELECT m.role::text AS role,
           u.display_name AS operator_name,
           ma.name AS business_name,
           sa.name AS branch_name,
           ma.compliance_timezone,
           btrim(ma.sending_currency_code) AS currency_code,
           c.minor_unit_exponent AS currency_exponent
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    JOIN app.main_agents ma ON ma.id = m.main_agent_id
    JOIN app.sub_agents sa ON sa.id = m.sub_agent_id AND sa.main_agent_id = m.main_agent_id
    LEFT JOIN app.currencies c ON c.code = ma.sending_currency_code
    WHERE m.id = ${input.membershipId}::uuid
      AND m.app_user_id = ${input.appUserId}::uuid
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
      AND m.role = 'OPERATOR'
  `;
  return scopeRows[0] ?? null;
}

export function createTransferDayReport(prisma: PrismaClient): TransferDayReportRepository {
  return {
    async read(input) {
      const scope = await readOperatorScope(prisma, input);
      if (!scope) {
        return { status: "forbidden" };
      }
      const timezone = scope.compliance_timezone?.trim() ?? "";
      if (!timezone) {
        return { status: "ok", value: blankReport(scope) };
      }
      const dayWindow = await readWindow(prisma, timezone);
      if (!dayWindow) {
        return { status: "ok", value: blankReport(scope) };
      }
      const transferRows = await prisma.$queryRaw<TransferRow[]>`
        SELECT r.id::text AS id,
               r.transfer_reference,
               p.served_at AS sent_at,
               btrim(concat_ws(' ', nullif(btrim(r.sender_given_name), ''), nullif(btrim(r.sender_family_name), ''))) AS sender_name,
               btrim(concat_ws(' ', nullif(btrim(r.receiver_given_name), ''), nullif(btrim(r.receiver_family_name), ''))) AS receiver_name,
               btrim(r.destination_country) AS destination_country,
               cc.name AS destination_country_name,
               nullif(btrim(r.destination_city), '') AS destination_city,
               COALESCE(NULLIF(btrim(r.purpose_label), ''), NULLIF(btrim(r.purpose_code), '')) AS purpose_label,
               r.source_amount_minor::text AS source_amount_minor,
               r.fee_minor::text AS fee_minor,
               r.total_debit_minor::text AS total_minor,
               btrim(r.currency_code) AS currency_code,
               r.status::text AS status
        FROM app.remittance_agent_participations p
        JOIN app.remittances r
          ON r.id = p.remittance_id
         AND r.main_agent_id = p.main_agent_id
        LEFT JOIN app.country_catalog cc ON cc.code = r.destination_country
        WHERE p.membership_id = ${input.membershipId}::uuid
          AND p.side = 'SEND'
          AND p.served_at >= ${dayWindow.todayStart}
          AND p.served_at < ${dayWindow.todayEnd}
        ORDER BY p.served_at ASC, r.transfer_reference ASC
      `;
      const rows = transferRows.map(mapRow);
      const currencyCode = scope.currency_code;
      return {
        status: "ok",
        value: {
          operatorName: scope.operator_name,
          businessName: scope.business_name,
          branchName: scope.branch_name,
          timezone,
          timezoneConfigured: true,
          dateLabel: dayLabel(dayWindow.todayStart, timezone),
          period: { start: iso(dayWindow.todayStart), end: iso(dayWindow.todayEnd) },
          currencyCode,
          currencyExponent: exponentOf(scope.currency_exponent),
          rows,
          totals: dayReportTotals(rows, currencyCode),
        },
      };
    },
    async readUnpaid(input) {
      const scope = await readOperatorScope(prisma, input);
      if (!scope) {
        return { status: "forbidden" };
      }
      const timezone = scope.compliance_timezone?.trim() ?? "";
      const transferRows = await unpaidRows(prisma, input.membershipId);
      const rows = transferRows.map(mapRow);
      const currencyCode = scope.currency_code;
      return {
        status: "ok",
        value: {
          operatorName: scope.operator_name,
          businessName: scope.business_name,
          branchName: scope.branch_name,
          timezone: timezone || null,
          timezoneConfigured: true,
          dateLabel: null,
          period: null,
          currencyCode,
          currencyExponent: exponentOf(scope.currency_exponent),
          rows,
          totals: dayReportTotals(rows, currencyCode),
        },
      };
    },
  };
}

function mapRow(row: TransferRow): DayReportRow {
  return {
    id: row.id,
    transferReference: row.transfer_reference,
    sentAt: iso(row.sent_at),
    senderName: partyLabel(row.sender_name),
    receiverName: partyLabel(row.receiver_name),
    destinationCountry: row.destination_country,
    destinationCountryName: row.destination_country_name,
    destinationCity: row.destination_city,
    purposeLabel: row.purpose_label,
    sourceAmountMinor: row.source_amount_minor,
    feeMinor: row.fee_minor,
    totalMinor: row.total_minor,
    currencyCode: row.currency_code,
    status: row.status,
    reviewNotice: row.review_notice ?? null,
  };
}

async function unpaidRows(prisma: PrismaClient, membershipId: string): Promise<TransferRow[]> {
  try {
    return await prisma.$queryRaw<TransferRow[]>`
      SELECT r.id::text AS id,
             r.transfer_reference,
             p.served_at AS sent_at,
             btrim(concat_ws(' ', nullif(btrim(r.sender_given_name), ''), nullif(btrim(r.sender_family_name), ''))) AS sender_name,
             btrim(concat_ws(' ', nullif(btrim(r.receiver_given_name), ''), nullif(btrim(r.receiver_family_name), ''))) AS receiver_name,
             btrim(r.destination_country) AS destination_country,
             cc.name AS destination_country_name,
             nullif(btrim(r.destination_city), '') AS destination_city,
             COALESCE(NULLIF(btrim(r.purpose_label), ''), NULLIF(btrim(r.purpose_code), '')) AS purpose_label,
             r.source_amount_minor::text AS source_amount_minor,
             r.fee_minor::text AS fee_minor,
             r.total_debit_minor::text AS total_minor,
             btrim(r.currency_code) AS currency_code,
             r.status::text AS status,
             CASE
               WHEN r.status::text <> 'PENDING_COMPLIANCE' THEN NULL
               WHEN EXISTS (
                 SELECT 1 FROM app.destination_country_reviews AS review
                 WHERE review.remittance_id = r.id AND review.status = 'PENDING'
               ) AND EXISTS (
                 SELECT 1 FROM app.compliance_cases AS compliance_case
                 WHERE compliance_case.remittance_id = r.id
                   AND compliance_case.status IN ('OPEN', 'INFORMATION_REQUESTED')
               ) THEN 'Pending compliance and main-agent review'
               WHEN EXISTS (
                 SELECT 1 FROM app.destination_country_reviews AS review
                 WHERE review.remittance_id = r.id AND review.status = 'PENDING'
               ) THEN 'Pending main-agent review'
               ELSE NULL
             END AS review_notice
      FROM app.remittance_agent_participations p
      JOIN app.remittances r
        ON r.id = p.remittance_id
       AND r.main_agent_id = p.main_agent_id
      LEFT JOIN app.country_catalog cc ON cc.code = r.destination_country
      WHERE p.membership_id = ${membershipId}::uuid
        AND p.side = 'SEND'
        AND r.status::text IN ('PAYOUT_PENDING', 'PENDING_COMPLIANCE')
      ORDER BY p.served_at DESC, r.transfer_reference ASC
    `;
  } catch (error) {
    if (!missingDestinationReviews(error)) {
      throw error;
    }
  }
  return prisma.$queryRaw<TransferRow[]>`
    SELECT r.id::text AS id,
           r.transfer_reference,
           p.served_at AS sent_at,
           btrim(concat_ws(' ', nullif(btrim(r.sender_given_name), ''), nullif(btrim(r.sender_family_name), ''))) AS sender_name,
           btrim(concat_ws(' ', nullif(btrim(r.receiver_given_name), ''), nullif(btrim(r.receiver_family_name), ''))) AS receiver_name,
           btrim(r.destination_country) AS destination_country,
           cc.name AS destination_country_name,
           nullif(btrim(r.destination_city), '') AS destination_city,
           COALESCE(NULLIF(btrim(r.purpose_label), ''), NULLIF(btrim(r.purpose_code), '')) AS purpose_label,
           r.source_amount_minor::text AS source_amount_minor,
           r.fee_minor::text AS fee_minor,
           r.total_debit_minor::text AS total_minor,
           btrim(r.currency_code) AS currency_code,
           r.status::text AS status
    FROM app.remittance_agent_participations p
    JOIN app.remittances r
      ON r.id = p.remittance_id
     AND r.main_agent_id = p.main_agent_id
    LEFT JOIN app.country_catalog cc ON cc.code = r.destination_country
    WHERE p.membership_id = ${membershipId}::uuid
      AND p.side = 'SEND'
      AND r.status::text IN ('PAYOUT_PENDING', 'PENDING_COMPLIANCE')
    ORDER BY p.served_at DESC, r.transfer_reference ASC
  `;
}

function missingDestinationReviews(error: unknown): boolean {
  const text = error instanceof Error ? error.message : "";
  return text.includes("42P01") && text.includes("destination_country_reviews");
}

async function readWindow(prisma: PrismaClient, timezone: string): Promise<{ todayStart: Date; todayEnd: Date } | null> {
  try {
    const rows = await prisma.$queryRaw<WindowRow[]>`
      SELECT (date_trunc('day', timezone(${timezone}, clock_timestamp())) AT TIME ZONE ${timezone}) AS today_start,
             ((date_trunc('day', timezone(${timezone}, clock_timestamp())) + interval '1 day') AT TIME ZONE ${timezone}) AS today_end
    `;
    const row = rows[0];
    if (!row) {
      return null;
    }
    return { todayStart: row.today_start, todayEnd: row.today_end };
  } catch {
    return null;
  }
}
