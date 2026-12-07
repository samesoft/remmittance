"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { formatMinorUnits } from "../../lib/money";
import { useSession } from "../../lib/session";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { LoadingState } from "../../ui/states";

type JournalLine = {
  account: string;
  debitMinor: string;
  creditMinor: string;
};

type JournalEntry = {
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
  lines: JournalLine[];
  debitMinor: string;
  creditMinor: string;
};

type JournalTotals = {
  count: number;
  debitMinor: string;
  creditMinor: string;
  currencyCode: string;
  balanced: boolean;
};

type JournalReport = {
  operatorName: string;
  businessName: string;
  branchName: string;
  timezone: string | null;
  timezoneConfigured: boolean;
  dateLabel: string | null;
  from: string | null;
  to: string | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  entries: JournalEntry[];
  totals: JournalTotals | null;
};

const kindLabel: Record<string, string> = {
  TRANSFER_DEBIT: "Transfer debit",
  CREDIT_DRAW: "Credit draw",
  REVERSAL: "Reversal",
  PREPAID_TOPUP: "Prepaid top-up",
  CREDIT_REPAYMENT: "Credit repayment",
  HOLD_PLACE: "Hold",
  HOLD_RELEASE: "Hold release",
  FEE: "Fee",
};

const accountLabel: Record<string, string> = {
  PREPAID: "Prepaid",
  CREDIT_RECEIVABLE: "Credit receivable",
  FEE_INCOME: "Fee income",
  CLEARING: "Clearing",
};

const statusLabel: Record<string, string> = {
  PAYOUT_PENDING: "Sent",
  PENDING_COMPLIANCE: "Pending compliance",
  PAID: "Paid",
  FUNDED: "Paid",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  DRAFT: "Draft",
};

function money(minor: string, exponent: number | null, currency: string): string {
  if (exponent === null) {
    return `${currency} ${minor}`;
  }
  return formatMinorUnits(minor, exponent, currency);
}

function clock(value: string, timezone: string | null, withDate: boolean): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  try {
    return new Intl.DateTimeFormat("en-GB", {
      ...(withDate ? { day: "2-digit", month: "short" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone ?? "UTC",
    }).format(date);
  } catch {
    return value;
  }
}

function place(entry: JournalEntry): string {
  const country = entry.destinationCountryName || entry.destinationCountry || "";
  if (entry.destinationCity && country) {
    return `${entry.destinationCity}, ${country}`;
  }
  return entry.destinationCity || country || "—";
}

function labelOf(map: Record<string, string>, value: string): string {
  return map[value] ?? value;
}

export default function TransferJournalPage() {
  const session = useSession();
  const [report, setReport] = useState<JournalReport | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    if (!session.token) {
      return;
    }
    let active = true;
    setLoaded(false);
    const path = applied
      ? `/platform/journal?from=${encodeURIComponent(applied.from)}&to=${encodeURIComponent(applied.to)}`
      : "/platform/journal";
    void apiRequest<JournalReport>(path, session.token).then((result) => {
      if (!active) {
        return;
      }
      setLoaded(true);
      if (!result.ok) {
        setReport(null);
        setError(
          result.status === 400
            ? "Enter a from date that is on or before the to date."
            : result.status === 403
              ? "The journal is open to system users who have this page."
              : "The journal could not be loaded.",
        );
        return;
      }
      setReport(result.data);
      setFromDate((current) => current || result.data.from || "");
      setToDate((current) => current || result.data.to || "");
      setSelectedId(null);
      setError("");
    });
    return () => {
      active = false;
    };
  }, [session.token, applied]);

  function applyRange(event: { preventDefault(): void }): void {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
      setError("Enter a from date that is on or before the to date.");
      return;
    }
    setApplied({ from: fromDate, to: toDate });
  }

  const exponent = report?.currencyExponent ?? null;
  const currency = report?.currencyCode ?? report?.totals?.currencyCode ?? "";
  const selected = report?.entries.find((entry) => entry.id === selectedId) ?? null;
  const detailEntries = report?.entries ?? [];
  const severalDays = Boolean(report?.from && report.to && report.from !== report.to);

  return (
    <ListPage
      className="print-sheet day-report journal-report ui-list-compact"
      header={
        <PageHeader
          title="Journal"
          description={
            report
              ? `${report.businessName} · ${report.operatorName}`
              : "Posted entries across every agent. Dates use the company timezone."
          }
          action={
            <span className="print-hide">
              <Button variant="secondary" onClick={() => window.print()} disabled={!report?.timezoneConfigured}>
                Print
              </Button>
            </span>
          }
        />
      }
      filters={
        <form className="ui-form journal-filters print-hide" onSubmit={applyRange}>
          <label>
            From
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} required />
          </label>
          <label>
            To
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} required />
          </label>
          <Button type="submit" variant="secondary" disabled={!loaded && !error}>
            Apply
          </Button>
        </form>
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!loaded && !error && session.token ? <LoadingState label="Loading the journal." /> : null}
      {report && !report.timezoneConfigured ? (
        <EmptyState
          title="The day is not configured"
          description="Set the compliance timezone before this desk can list today's journal. Nothing is shown as zero."
        />
      ) : null}
      {report?.timezoneConfigured ? (
        <>
          <p className="day-report-summary">
            <strong>{report.dateLabel}</strong>
            {report.timezone ? <span>{report.timezone}</span> : null}
            {report.totals ? (
              <span>
                {report.totals.count} {report.totals.count === 1 ? "entry" : "entries"}
                {" · "}
                Debits {money(report.totals.debitMinor, exponent, report.totals.currencyCode)}
                {" · "}
                Credits {money(report.totals.creditMinor, exponent, report.totals.currencyCode)}
              </span>
            ) : report.entries.length > 0 ? (
              <span>Amounts are not added because these entries are not all in one currency.</span>
            ) : null}
            {report.totals && !report.totals.balanced ? <span>These entries do not balance.</span> : null}
            <span>A reservation does not post a journal. A reversal stays as its own entry.</span>
          </p>
          {report.entries.length === 0 ? (
            <EmptyState
              title={severalDays ? "No journal entries in this period" : "No journal entries posted on this day"}
              description="Nothing was posted in the dates you chose. Reserving a transfer does not post a journal. A capture, top-up, repayment, or reversal does."
            />
          ) : (
            <DataTable
              className="day-report-table"
              caption={`Journal entries posted on ${report.dateLabel ?? "today"}`}
              columns={[
                { key: "time", header: "Time" },
                { key: "agent", header: "Agent" },
                { key: "kind", header: "Kind" },
                { key: "reference", header: "Reference" },
                { key: "sender", header: "Sender" },
                { key: "receiver", header: "Receiver" },
                { key: "purpose", header: "Purpose" },
                { key: "status", header: "Status" },
                { key: "debit", header: "Debit", align: "end" },
                { key: "credit", header: "Credit", align: "end" },
              ]}
              rows={report.entries.map((entry) => {
                const amount = (minor: string) => (
                  <span className="day-money">{money(minor, exponent, entry.currencyCode || currency)}</span>
                );
                const unbalanced = entry.debitMinor !== entry.creditMinor;
                return {
                  id: entry.id,
                  selected: entry.id === selectedId,
                  className: unbalanced ? "is-unbalanced" : undefined,
                  onSelect: () => {
                    setSelectedId((current) => {
                      const next = current === entry.id ? null : entry.id;
                      if (next) {
                        queueMicrotask(() => document.getElementById(`journal-line-${next}`)?.scrollIntoView({ block: "nearest" }));
                      }
                      return next;
                    });
                  },
                  cells: {
                    time: clock(entry.postedAt, report.timezone, severalDays),
                    agent: entry.agentName,
                    kind: labelOf(kindLabel, entry.kind),
                    reference: entry.transferId ? (
                      <Link href={`/desk/transfers/${entry.transferId}`} onClick={(event) => event.stopPropagation()}>
                        {entry.transferReference}
                      </Link>
                    ) : (
                      entry.transferReference || "—"
                    ),
                    sender: entry.senderName,
                    receiver: entry.receiverName,
                    purpose: entry.purposeLabel ?? "—",
                    status: entry.status ? (statusLabel[entry.status] ?? entry.status) : "—",
                    debit: amount(entry.debitMinor),
                    credit: amount(entry.creditMinor),
                  },
                };
              })}
            />
          )}
          {report.entries.length > 0 ? (
            <section className="journal-detail">
              <h2>Details</h2>
              {selected ? (
                <p className="journal-facts">
                  <strong>{selected.transferReference || "—"}</strong>
                  <span>{selected.agentName}</span>
                  <span>{labelOf(kindLabel, selected.kind)}</span>
                  <span>{clock(selected.postedAt, report.timezone, severalDays)}</span>
                  <span>Sender {selected.senderName}</span>
                  <span>Receiver {selected.receiverName}</span>
                  <span>{place(selected)}</span>
                  <span>Purpose {selected.purposeLabel ?? "—"}</span>
                  <span>Send {money(selected.sourceAmountMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>Fee {money(selected.feeMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>Due {money(selected.totalMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>{selected.status ? (statusLabel[selected.status] ?? selected.status) : "—"}</span>
                  {selected.debitMinor !== selected.creditMinor ? <span>This entry does not balance.</span> : null}
                </p>
              ) : (
                <p className="send-note print-hide">
                  Select an entry to see the sender, receiver, destination, and amounts on that transfer. The lines below are the postings in this period.
                </p>
              )}
              <DataTable
                className="day-report-table"
                caption={`Journal lines posted on ${report.dateLabel ?? "today"}`}
                columns={[
                  { key: "time", header: "Time" },
                  { key: "reference", header: "Reference" },
                  { key: "kind", header: "Kind" },
                  { key: "account", header: "Account" },
                  { key: "debit", header: "Debit", align: "end" },
                  { key: "credit", header: "Credit", align: "end" },
                ]}
                rows={detailEntries.flatMap((entry) =>
                  entry.lines.map((line, index) => ({
                    id: `${entry.id}-${index}`,
                    selected: entry.id === selectedId,
                    cells: {
                      time: index === 0 ? <span id={`journal-line-${entry.id}`}>{clock(entry.postedAt, report.timezone, severalDays)}</span> : clock(entry.postedAt, report.timezone, severalDays),
                      reference: entry.transferReference,
                      kind: labelOf(kindLabel, entry.kind),
                      account: labelOf(accountLabel, line.account),
                      debit: <span className="day-money">{money(line.debitMinor, exponent, entry.currencyCode || currency)}</span>,
                      credit: <span className="day-money">{money(line.creditMinor, exponent, entry.currencyCode || currency)}</span>,
                    },
                  })),
                )}
              />
            </section>
          ) : null}
        </>
      ) : null}
    </ListPage>
  );
}
