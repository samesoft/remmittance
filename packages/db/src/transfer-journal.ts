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
  period: { start: string; end: string } | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  entries: JournalEntryView[];
  totals: JournalDayTotals | null;
};

export type TransferJournalResult =
  | { status: "ok"; value: TransferJournalReport }
  | { status: "forbidden" };

export type TransferJournalRepository = {
  read(input: { appUserId: string; membershipId: string }): Promise<TransferJournalResult>;
};

type ScopeRow = {
  main_agent_id: string;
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
    branchName: scope.branch_name,
    timezone: null,
    timezoneConfigured: false,
    dateLabel: null,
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
        SELECT m.main_agent_id::text AS main_agent_id,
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
      const scope = scopeRows[0];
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
      const journalRows = await prisma.$queryRaw<JournalRow[]>`
        SELECT e.id::text AS entry_id,
               e.posted_at,
               e.kind::text AS kind,
               r.id::text AS transfer_id,
               r.transfer_reference,
               r.status::text AS status,
               btrim(concat_ws(' ', nullif(btrim(r.sender_given_name), ''), nullif(btrim(r.sender_family_name), ''))) AS sender_name,
               btrim(concat_ws(' ', nullif(btrim(r.receiver_given_name), ''), nullif(btrim(r.receiver_family_name), ''))) AS receiver_name,
               btrim(r.destination_country) AS destination_country,
               cc.name AS destination_country_name,
               nullif(btrim(r.destination_city), '') AS destination_city,
               COALESCE(NULLIF(btrim(r.purpose_label), ''), NULLIF(btrim(r.purpose_code), '')) AS purpose_label,
               r.source_amount_minor::text AS source_amount_minor,
               r.fee_minor::text AS fee_minor,
               r.total_debit_minor::text AS total_minor,
               btrim(e.currency_code) AS currency_code,
               a.kind::text AS account,
               l.debit_minor::text AS debit_minor,
               l.credit_minor::text AS credit_minor
        FROM app.journal_entries e
        JOIN app.remittances r
          ON r.id = e.remittance_id
         AND r.main_agent_id = e.main_agent_id
        JOIN app.remittance_agent_participations p
          ON p.remittance_id = r.id
         AND p.main_agent_id = r.main_agent_id
         AND p.side = 'SEND'
         AND p.membership_id = ${input.membershipId}::uuid
        JOIN app.journal_lines l
          ON l.journal_entry_id = e.id
         AND l.main_agent_id = e.main_agent_id
        JOIN app.ledger_accounts a
          ON a.id = l.ledger_account_id
         AND a.main_agent_id = l.main_agent_id
        LEFT JOIN app.country_catalog cc ON cc.code = r.destination_country
        WHERE e.main_agent_id = ${scope.main_agent_id}::uuid
          AND e.remittance_id IS NOT NULL
          AND e.posted_at >= ${dayWindow.todayStart}
          AND e.posted_at < ${dayWindow.todayEnd}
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
          branchName: scope.branch_name,
          timezone,
          timezoneConfigured: true,
          dateLabel: dayLabel(dayWindow.todayStart, timezone),
          period: { start: iso(dayWindow.todayStart), end: iso(dayWindow.todayEnd) },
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
    senderName: row.sender_name,
    receiverName: row.receiver_name,
    destinationCountry: row.destination_country,
    destinationCountryName: row.destination_country_name,
    destinationCity: row.destination_city,
    purposeLabel: row.purpose_label,
    sourceAmountMinor: row.source_amount_minor,
    feeMinor: row.fee_minor,
    totalMinor: row.total_minor,
    currencyCode: row.currency_code,
    account: row.account,
    debitMinor: row.debit_minor,
    creditMinor: row.credit_minor,
  };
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
