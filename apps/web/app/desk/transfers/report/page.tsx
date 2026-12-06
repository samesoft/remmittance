"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { formatMinorUnits } from "../../../lib/money";
import { useSession } from "../../../lib/session";
import { readMembershipId, subscribeMembership } from "../../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";

type ReportRow = {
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
};

type ReportTotals = {
  count: number;
  principalMinor: string;
  feeMinor: string;
  totalMinor: string;
  currencyCode: string;
};

type DayReport = {
  operatorName: string;
  businessName: string;
  branchName: string;
  timezone: string | null;
  timezoneConfigured: boolean;
  dateLabel: string | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  rows: ReportRow[];
  totals: ReportTotals | null;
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

function place(row: ReportRow): string {
  const country = row.destinationCountryName || row.destinationCountry || "";
  if (row.destinationCity && country) {
    return `${row.destinationCity}, ${country}`;
  }
  return row.destinationCity || country || "—";
}

export default function TransferDayReportPage() {
  const session = useSession();
  const [membershipId, setMembershipId] = useState("");
  const [report, setReport] = useState<DayReport | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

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
    void apiRequest<DayReport>("/me/transfer-day-report", session.token, {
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
            ? "This report lists transfers you sent. It is not the branch book."
            : "Today's transfers could not be loaded.",
        );
        return;
      }
      setReport(result.data);
      setError("");
    });
    return () => {
      active = false;
    };
  }, [session.token, membershipId]);

  const exponent = report?.currencyExponent ?? null;
  const currency = report?.currencyCode ?? report?.totals?.currencyCode ?? "";

  return (
    <ListPage
      className="print-sheet day-report"
      header={
        <PageHeader
          title="Today's transfers"
          description={
            report
              ? `${report.businessName} · ${report.branchName} · ${report.operatorName}. Transfers you sent today. This is not the branch book.`
              : "Transfers you sent today. This is not the branch book."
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
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!membershipId && session.token ? <p className="send-note">Choose a workspace to see today's transfers.</p> : null}
      {!loaded && !error && membershipId ? <p className="send-note">Loading today's transfers.</p> : null}
      {report && !report.timezoneConfigured ? (
        <EmptyState
          title="The day is not configured"
          description="Set the compliance timezone before this desk can list today's transfers. Nothing is shown as zero."
        />
      ) : null}
      {report?.timezoneConfigured ? (
        <>
          <p className="day-report-date">
            {report.dateLabel}
            {report.timezone ? ` · ${report.timezone}` : ""}
          </p>
          {report.totals ? (
            <p className="day-report-totals">
              {report.totals.count} {report.totals.count === 1 ? "transfer" : "transfers"}
              {" · "}
              Send {money(report.totals.principalMinor, exponent, report.totals.currencyCode)}
              {" · "}
              Fee {money(report.totals.feeMinor, exponent, report.totals.currencyCode)}
              {" · "}
              Amount due {money(report.totals.totalMinor, exponent, report.totals.currencyCode)}
            </p>
          ) : report.rows.length > 0 ? (
            <InlineAlert tone="info">These transfers are not all in one currency, so the totals are not added together.</InlineAlert>
          ) : null}
          {report.rows.length === 0 ? (
            <EmptyState title="No transfers sent today" description="A transfer appears here when you send it today." />
          ) : (
            <DataTable
              caption={`Transfers sent on ${report.dateLabel ?? "today"}`}
              columns={[
                { key: "time", header: "Time" },
                { key: "reference", header: "Reference" },
                { key: "sender", header: "Sender" },
                { key: "receiver", header: "Receiver" },
                { key: "place", header: "Destination", priority: "secondary" },
                { key: "purpose", header: "Purpose", priority: "secondary" },
                { key: "send", header: "Send", align: "end" },
                { key: "fee", header: "Fee", align: "end", priority: "secondary" },
                { key: "due", header: "Amount due", align: "end" },
                { key: "status", header: "Status" },
              ]}
              rows={report.rows.map((row) => ({
                id: row.id,
                cells: {
                  time: clock(row.sentAt, report.timezone),
                  reference: <Link href={`/desk/transfers/${row.id}`}>{row.transferReference}</Link>,
                  sender: row.senderName,
                  receiver: row.receiverName,
                  place: place(row),
                  purpose: row.purposeLabel ?? "—",
                  send: money(row.sourceAmountMinor, exponent, row.currencyCode || currency),
                  fee: money(row.feeMinor, exponent, row.currencyCode || currency),
                  due: money(row.totalMinor, exponent, row.currencyCode || currency),
                  status: statusLabel[row.status] ?? row.status,
                },
              }))}
            />
          )}
        </>
      ) : null}
    </ListPage>
  );
}
