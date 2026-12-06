"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { formatMinorUnits } from "../../../lib/money";
import { useSession } from "../../../lib/session";
import { readMembershipId, subscribeMembership } from "../../../lib/workspace";
import { Button, ButtonLink, DataTable, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";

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

function clock(value: string, timezone: string | null): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  try {
    return new Intl.DateTimeFormat("en-GB", {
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
  const [membershipId, setMembershipId] = useState("");
  const [report, setReport] = useState<JournalReport | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setMembershipId(readMembershipId());
    return subscribeMembership(() => setMembershipId(readMembershipId()));
  }, []);

  useEffect(() => {
    if (!session.token || !membershipId) {
      return;
    }
    let active = true;
    setLoaded(false);
    void apiRequest<JournalReport>("/me/transfer-journal", session.token, {
      headers: { "x-membership-id": membershipId },
    }).then((result) => {
      if (!active) {
        return;
      }
      setLoaded(true);
      if (!result.ok) {
        setReport(null);
        setError(
          result.status === 403
            ? "This report lists journal entries for transfers you sent. It is not the branch book."
            : "The journal could not be loaded.",
        );
        return;
      }
      setReport(result.data);
      setSelectedId(null);
      setError("");
    });
    return () => {
      active = false;
    };
  }, [session.token, membershipId]);

  const exponent = report?.currencyExponent ?? null;
  const currency = report?.currencyCode ?? report?.totals?.currencyCode ?? "";
  const selected = report?.entries.find((entry) => entry.id === selectedId) ?? null;
  const detailEntries = report?.entries ?? [];

  return (
    <ListPage
      className="print-sheet day-report journal-report ui-list-compact"
      header={
        <PageHeader
          title="Journal"
          description={
            report
              ? `${report.businessName} · ${report.branchName} · ${report.operatorName}`
              : "Posted entries for transfers you sent today."
          }
          action={
            <span className="print-hide">
              <ButtonLink href="/desk/transfers/report" variant="secondary">
                Today's transfers
              </ButtonLink>
              <Button variant="secondary" onClick={() => window.print()} disabled={!report?.timezoneConfigured}>
                Print
              </Button>
            </span>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!membershipId && session.token ? <p className="send-note">Choose a workspace to see the journal.</p> : null}
      {!loaded && !error && membershipId ? <p className="send-note">Loading the journal.</p> : null}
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
              title="No journal entries posted today"
              description="A transfer appears here when its capture or reversal is posted today. Reserving it does not post a journal."
            />
          ) : (
            <DataTable
              className="day-report-table"
              caption={`Journal entries posted on ${report.dateLabel ?? "today"}`}
              columns={[
                { key: "time", header: "Time" },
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
                    time: clock(entry.postedAt, report.timezone),
                    kind: labelOf(kindLabel, entry.kind),
                    reference: (
                      <Link href={`/desk/transfers/${entry.transferId}`} onClick={(event) => event.stopPropagation()}>
                        {entry.transferReference}
                      </Link>
                    ),
                    sender: entry.senderName,
                    receiver: entry.receiverName,
                    purpose: entry.purposeLabel ?? "—",
                    status: statusLabel[entry.status] ?? entry.status,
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
                  <strong>{selected.transferReference}</strong>
                  <span>{labelOf(kindLabel, selected.kind)}</span>
                  <span>{clock(selected.postedAt, report.timezone)}</span>
                  <span>Sender {selected.senderName}</span>
                  <span>Receiver {selected.receiverName}</span>
                  <span>{place(selected)}</span>
                  <span>Purpose {selected.purposeLabel ?? "—"}</span>
                  <span>Send {money(selected.sourceAmountMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>Fee {money(selected.feeMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>Due {money(selected.totalMinor, exponent, selected.currencyCode || currency)}</span>
                  <span>{statusLabel[selected.status] ?? selected.status}</span>
                  {selected.debitMinor !== selected.creditMinor ? <span>This entry does not balance.</span> : null}
                </p>
              ) : (
                <p className="send-note print-hide">
                  Select an entry to see the sender, receiver, destination, and amounts on that transfer. The lines below are every posting from today.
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
                      time: index === 0 ? <span id={`journal-line-${entry.id}`}>{clock(entry.postedAt, report.timezone)}</span> : clock(entry.postedAt, report.timezone),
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
