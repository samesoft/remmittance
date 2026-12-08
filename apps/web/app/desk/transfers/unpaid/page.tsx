"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { formatMinorUnits } from "../../../lib/money";
import { useSession } from "../../../lib/session";
import { readMembershipId, subscribeMembership } from "../../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";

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
};

const statusLabel: Record<string, string> = {
  PAYOUT_PENDING: "Sent",
  PENDING_COMPLIANCE: "Pending compliance",
};

function isUnpaid(status: string): boolean {
  return status === "PAYOUT_PENDING" || status === "PENDING_COMPLIANCE";
}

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

function addMinor(left: string, right: string): string {
  return (BigInt(left) + BigInt(right)).toString();
}

export default function UnpaidTodayPage() {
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
            ? "This list shows transfers you sent. It is not the branch book."
            : "Unpaid transfers could not be loaded.",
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

  const rows = report?.rows.filter((row) => isUnpaid(row.status)) ?? [];
  const exponent = report?.currencyExponent ?? null;
  const currencies = new Set(rows.map((row) => row.currencyCode));
  const oneCurrency = currencies.size === 1;
  const currency = oneCurrency ? rows[0]?.currencyCode ?? report?.currencyCode ?? "" : "";
  const principal = oneCurrency ? rows.reduce((sum, row) => addMinor(sum, row.sourceAmountMinor), "0") : null;
  const fee = oneCurrency ? rows.reduce((sum, row) => addMinor(sum, row.feeMinor), "0") : null;
  const due = oneCurrency ? rows.reduce((sum, row) => addMinor(sum, row.totalMinor), "0") : null;

  return (
    <ListPage
      className="print-sheet day-report ui-list-compact"
      header={
        <PageHeader
          title="Unpaid today"
          description={
            report
              ? `${report.businessName} · ${report.branchName} · ${report.operatorName}`
              : "Transfers you sent today that the receiver has not been paid."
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
      {!membershipId && session.token ? <p className="send-note">Choose a workspace to see unpaid transfers.</p> : null}
      {!loaded && !error && membershipId ? <LoadingState label="Loading unpaid transfers." /> : null}
      {report && !report.timezoneConfigured ? (
        <EmptyState
          title="The day is not configured"
          description="Set the compliance timezone before this desk can list today's unpaid transfers. Nothing is shown as zero."
        />
      ) : null}
      {report?.timezoneConfigured ? (
        <>
          <p className="day-report-summary">
            <strong>{report.dateLabel}</strong>
            {report.timezone ? <span>{report.timezone}</span> : null}
            {principal !== null && fee !== null && due !== null ? (
              <span>
                {rows.length} {rows.length === 1 ? "transfer" : "transfers"}
                {" · "}
                Send {money(principal, exponent, currency)}
                {" · "}
                Fee {money(fee, exponent, currency)}
                {" · "}
                Due {money(due, exponent, currency)}
              </span>
            ) : rows.length > 0 ? (
              <span>Amounts are not added because these transfers are not all in one currency.</span>
            ) : null}
          </p>
          {rows.length === 0 ? (
            <EmptyState
              title="No unpaid transfers today"
              description="A transfer stays here after you send it today until the receiver is paid. Paid, failed, and cancelled transfers are not listed."
            />
          ) : (
            <DataTable
              className="day-report-table"
              caption={`Unpaid transfers sent on ${report.dateLabel ?? "today"}`}
              columns={[
                { key: "time", header: "Time" },
                { key: "reference", header: "Reference" },
                { key: "sender", header: "Sender" },
                { key: "receiver", header: "Receiver" },
                { key: "place", header: "Destination" },
                { key: "purpose", header: "Purpose" },
                { key: "send", header: "Send", align: "end" },
                { key: "fee", header: "Fee", align: "end" },
                { key: "due", header: "Due", align: "end" },
                { key: "status", header: "Status" },
              ]}
              rows={rows.map((row) => {
                const amount = (minor: string) => (
                  <span className="day-money">{money(minor, exponent, row.currencyCode || currency)}</span>
                );
                return {
                  id: row.id,
                  cells: {
                    time: clock(row.sentAt, report.timezone),
                    reference: <Link href={`/desk/transfers/${row.id}`}>{row.transferReference}</Link>,
                    sender: row.senderName,
                    receiver: row.receiverName,
                    place: place(row),
                    purpose: row.purposeLabel ?? "—",
                    send: amount(row.sourceAmountMinor),
                    fee: amount(row.feeMinor),
                    due: amount(row.totalMinor),
                    status: statusLabel[row.status] ?? row.status,
                  },
                };
              })}
            />
          )}
        </>
      ) : null}
    </ListPage>
  );
}
