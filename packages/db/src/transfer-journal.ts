import type { PrismaClient } from "./generated/prisma/client";
import { dayLabel, partyLabel } from "./transfer-day-report";

export type JournalLineView = {
  account: string;
  debitMinor: string;
  creditMinor: string;
};

export type JournalEntryView = {
  id: string;
  postedAt: string;
  kind: string;
  transferId: string;
  transferReference: string;
  status: string;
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
  agentName: string;
  lines: JournalLineView[];
  debitMinor: string;
  creditMinor: string;
};

export type JournalSourceLine = {
  entryId: string;
  postedAt: string;
  kind: string;
  transferId: string;
  transferReference: string;
  status: string;
  senderName: string | null;
  receiverName: string | null;
  destinationCountry: string | null;
  destinationCountryName: string | null;
  destinationCity: string | null;
  purposeLabel: string | null;
  sourceAmountMinor: string;
  feeMinor: string;
  totalMinor: string;
  currencyCode: string;
  agentName: string;
  account: string;
  debitMinor: string;
  creditMinor: string;
};

export type JournalDayTotals = {
  count: number;
  debitMinor: string;
  creditMinor: string;
  currencyCode: string;
  balanced: boolean;
};

export type TransferJournalReport = {
  operatorName: string;
  businessName: string;
  branchName: string;
  timezone: string | null;
  timezoneConfigured: boolean;
  dateLabel: string | null;
  from: string | null;
  to: string | null;
  period: { start: string; end: string } | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  entries: JournalEntryView[];
  totals: JournalDayTotals | null;
};

export type TransferJournalResult =
  | { status: "ok"; value: TransferJournalReport }
  | { status: "forbidden" };

export type TransferJournalRead = {
  appUserId: string;
  from?: string;
  to?: string;
};

export type TransferJournalRepository = {
  read(input: TransferJournalRead): Promise<TransferJournalResult>;
};

const calendarDatePattern = /^\d{4}-\d{2}-\d{2}$/;

function calendarDate(value: string): boolean {
  if (!calendarDatePattern.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Both dates, or neither. Neither means the company day that is in progress. */
export function journalDateRange(
  from: unknown,
  to: unknown,
): { ok: true; from?: string; to?: string } | { ok: false } {
  if (from === undefined && to === undefined) {
    return { ok: true };
  }
  if (typeof from !== "string" || typeof to !== "string" || !calendarDate(from) || !calendarDate(to) || from > to) {
    return { ok: false };
  }
  return { ok: true, from, to };
}

/** Inclusive calendar range. `end` is the first instant after the last day. */
export function journalPeriodLabel(start: Date | string, end: Date | string, timezone: string): string {
  const endDate = end instanceof Date ? end : new Date(end);
  const lastInstant = new Date(endDate.getTime() - 1);
  const startLabel = dayLabel(start, timezone);
  const endLabel = dayLabel(lastInstant, timezone);
  return startLabel === endLabel ? startLabel : `${startLabel} to ${endLabel}`;
}

type ScopeRow = {
  operator_name: string;
  business_name: string;
  timezone: string | null;
  currency_code: string | null;
  currency_exponent: number | string | null;
};

type WindowRow = {
  range_start: Date;
  range_end: Date;
  from_date: string;
  to_date: string;
};

type JournalRow = {
  entry_id: string;
  posted_at: Date;
  kind: string;
  transfer_id: string;
  transfer_reference: string;
  status: string;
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
  agent_name: string;
  account: string;
  debit_minor: string;
  credit_minor: string;
};

function addMinor(left: string, right: string): string {
  return (BigInt(left) + BigInt(right)).toString();
}

/** Group posted lines into entries. A reversal stays as its own entry. */
export function assembleJournal(lines: readonly JournalSourceLine[]): JournalEntryView[] {
  const order: string[] = [];
  const grouped = new Map<string, JournalEntryView>();
  for (const line of lines) {
    let entry = grouped.get(line.entryId);
    if (!entry) {
      entry = {
        id: line.entryId,
        postedAt: line.postedAt,
        kind: line.kind,
        transferId: line.transferId,
        transferReference: line.transferReference,
        status: line.status,
        senderName: partyLabel(line.senderName),
        receiverName: partyLabel(line.receiverName),
        destinationCountry: line.destinationCountry,
        destinationCountryName: line.destinationCountryName,
        destinationCity: line.destinationCity,
        purposeLabel: line.purposeLabel,
        sourceAmountMinor: line.sourceAmountMinor,
        feeMinor: line.feeMinor,
        totalMinor: line.totalMinor,
        currencyCode: line.currencyCode,
        agentName: line.agentName,
        lines: [],
        debitMinor: "0",
        creditMinor: "0",
      };
      grouped.set(line.entryId, entry);
      order.push(line.entryId);
    }
    entry.lines.push({
      account: line.account,
      debitMinor: line.debitMinor,
      creditMinor: line.creditMinor,
    });
    entry.debitMinor = addMinor(entry.debitMinor, line.debitMinor);
    entry.creditMinor = addMinor(entry.creditMinor, line.creditMinor);
  }
  return order.map((id) => {
    const entry = grouped.get(id);
    if (!entry) {
      throw new Error("journal entry was not grouped");
    }
    return entry;
  });
}

export function journalDayTotals(
  entries: readonly JournalEntryView[],
  currencyCode: string | null,
): JournalDayTotals | null {
  const currency = currencyCode ?? (entries.length > 0 ? entries[0]?.currencyCode ?? null : null);
  if (!currency) {
    return null;
  }
  if (entries.some((entry) => entry.currencyCode !== currency)) {
    return null;
  }
  let debit = 0n;
  let credit = 0n;
  for (const entry of entries) {
    debit += BigInt(entry.debitMinor);
    credit += BigInt(entry.creditMinor);
  }
  return {
    count: entries.length,
    debitMinor: debit.toString(),
    creditMinor: credit.toString(),
    currencyCode: currency,
    balanced: debit === credit,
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

function blankReport(scope: ScopeRow): TransferJournalReport {
  return {
    operatorName: scope.operator_name,
    businessName: scope.business_name,
    branchName: "",
    timezone: null,
    timezoneConfigured: false,
    dateLabel: null,
    from: null,
    to: null,
    period: null,
    currencyCode: scope.currency_code,
    currencyExponent: exponentOf(scope.currency_exponent),
    entries: [],
    totals: null,
  };
}

export function createTransferJournal(prisma: PrismaClient): TransferJournalRepository {
  return {
    async read(input) {
      const scopeRows = await prisma.$queryRaw<ScopeRow[]>`
        SELECT u.display_name AS operator_name,
               COALESCE(NULLIF(btrim(c.trading_name), ''), c.legal_name) AS business_name,
               c.timezone,
               btrim(c.default_currency_code) AS currency_code,
               cur.minor_unit_exponent AS currency_exponent
        FROM app.platform_grants g
        JOIN app.app_users u ON u.id = g.app_user_id
        JOIN app.role_menu_grants menu
          ON menu.role = g.role::text
         AND menu.href = '/platform/journal'
        JOIN app.platform_companies c ON TRUE
        LEFT JOIN app.currencies cur ON cur.code = c.default_currency_code
        WHERE g.app_user_id = ${input.appUserId}::uuid
          AND u.disabled_at IS NULL
          AND g.role::text IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE')
        LIMIT 1
      `;
      const scope = scopeRows[0];
      if (!scope) {
        return { status: "forbidden" };
      }
      const timezone = scope.timezone?.trim() ?? "";
      if (!timezone) {
        return { status: "ok", value: blankReport(scope) };
      }
      const range = await readRange(prisma, timezone, input.from ?? null, input.to ?? null);
      if (!range) {
        return { status: "ok", value: blankReport(scope) };
      }
      const journalRows = await prisma.$queryRaw<JournalRow[]>`
        SELECT e.id::text AS entry_id,
               e.posted_at,
               e.kind::text AS kind,
               COALESCE(r.id::text, '') AS transfer_id,
               COALESCE(NULLIF(btrim(r.transfer_reference), ''), NULLIF(btrim(rc.reference), ''), '') AS transfer_reference,
               COALESCE(r.status::text, '') AS status,
               btrim(concat_ws(' ', nullif(btrim(r.sender_given_name), ''), nullif(btrim(r.sender_family_name), ''))) AS sender_name,
               btrim(concat_ws(' ', nullif(btrim(r.receiver_given_name), ''), nullif(btrim(r.receiver_family_name), ''))) AS receiver_name,
               btrim(r.destination_country) AS destination_country,
               cc.name AS destination_country_name,
               nullif(btrim(r.destination_city), '') AS destination_city,
               COALESCE(NULLIF(btrim(r.purpose_label), ''), NULLIF(btrim(r.purpose_code), '')) AS purpose_label,
               COALESCE(r.source_amount_minor, rc.amount_minor, 0)::text AS source_amount_minor,
               COALESCE(r.fee_minor, 0)::text AS fee_minor,
               COALESCE(r.total_debit_minor, rc.amount_minor, 0)::text AS total_minor,
               btrim(e.currency_code) AS currency_code,
               ma.name AS agent_name,
               a.kind::text AS account,
               l.debit_minor::text AS debit_minor,
               l.credit_minor::text AS credit_minor
        FROM app.journal_entries e
        JOIN app.main_agents ma ON ma.id = e.main_agent_id
        JOIN app.journal_lines l
          ON l.journal_entry_id = e.id
         AND l.main_agent_id = e.main_agent_id
        JOIN app.ledger_accounts a
          ON a.id = l.ledger_account_id
         AND a.main_agent_id = l.main_agent_id
        LEFT JOIN app.remittances r
          ON r.id = e.remittance_id
         AND r.main_agent_id = e.main_agent_id
        LEFT JOIN app.receipts rc
          ON rc.id = e.receipt_id
         AND rc.main_agent_id = e.main_agent_id
        LEFT JOIN app.country_catalog cc ON cc.code = r.destination_country
        WHERE e.posted_at >= ${range.start}
          AND e.posted_at < ${range.end}
        ORDER BY e.posted_at ASC, e.id ASC,
          CASE a.kind
            WHEN 'PREPAID' THEN 1
            WHEN 'CREDIT_RECEIVABLE' THEN 2
            WHEN 'FEE_INCOME' THEN 3
            WHEN 'CLEARING' THEN 4
            ELSE 5
          END,
          l.id ASC
      `;
      const entries = assembleJournal(journalRows.map(mapLine));
      const currencyCode = scope.currency_code;
      return {
        status: "ok",
        value: {
          operatorName: scope.operator_name,
          businessName: scope.business_name,
          branchName: "",
          timezone,
          timezoneConfigured: true,
          dateLabel: journalPeriodLabel(range.start, range.end, timezone),
          from: range.fromDate,
          to: range.toDate,
          period: { start: iso(range.start), end: iso(range.end) },
          currencyCode,
          currencyExponent: exponentOf(scope.currency_exponent),
          entries,
          totals: journalDayTotals(entries, currencyCode),
        },
      };
    },
  };
}

function mapLine(row: JournalRow): JournalSourceLine {
  return {
    entryId: row.entry_id,
    postedAt: iso(row.posted_at),
    kind: row.kind,
    transferId: row.transfer_id,
    transferReference: row.transfer_reference,
    status: row.status,
    senderName: row.transfer_id ? row.sender_name : "—",
    receiverName: row.transfer_id ? row.receiver_name : "—",
    destinationCountry: row.destination_country,
    destinationCountryName: row.destination_country_name,
    destinationCity: row.destination_city,
    purposeLabel: row.purpose_label,
    sourceAmountMinor: row.source_amount_minor,
    feeMinor: row.fee_minor,
    totalMinor: row.total_minor,
    currencyCode: row.currency_code,
    agentName: row.agent_name,
    account: row.account,
    debitMinor: row.debit_minor,
    creditMinor: row.credit_minor,
  };
}

async function readRange(
  prisma: PrismaClient,
  timezone: string,
  from: string | null,
  to: string | null,
): Promise<{ start: Date; end: Date; fromDate: string; toDate: string } | null> {
  try {
    const rows = from && to
      ? await prisma.$queryRaw<WindowRow[]>`
          SELECT (${from}::date::timestamp AT TIME ZONE ${timezone}) AS range_start,
                 ((${to}::date + 1)::timestamp AT TIME ZONE ${timezone}) AS range_end,
                 ${from} AS from_date,
                 ${to} AS to_date
        `
      : await prisma.$queryRaw<WindowRow[]>`
          SELECT (date_trunc('day', timezone(${timezone}, clock_timestamp())) AT TIME ZONE ${timezone}) AS range_start,
                 ((date_trunc('day', timezone(${timezone}, clock_timestamp())) + interval '1 day') AT TIME ZONE ${timezone}) AS range_end,
                 to_char(timezone(${timezone}, clock_timestamp()), 'YYYY-MM-DD') AS from_date,
                 to_char(timezone(${timezone}, clock_timestamp()), 'YYYY-MM-DD') AS to_date
        `;
    const row = rows[0];
    if (!row?.from_date || !row.to_date) {
      return null;
    }
    return { start: row.range_start, end: row.range_end, fromDate: row.from_date, toDate: row.to_date };
  } catch {
    return null;
  }
}
