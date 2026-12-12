"use client";

import { useEffect, useState } from "react";
import { apiRequest, dollarsToMinor, formatMinor } from "../../lib/api";
import { useCountryCatalog } from "../../lib/country-catalog";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";

type LimitRow = {
  countryCode: string;
  countryName: string;
  limitMinor: number;
  monthlyLimitMinor: number | null;
  currencyCode: string;
};

type ReviewRow = {
  id: string;
  transferReference: string;
  senderName: string;
  receiverName: string;
  countryCode: string;
  countryName: string;
  principalMinor: number;
  limitMinor: number;
  monthlyLimitMinor: number | null;
  priorMinor: number | null;
  trigger: "PER_TRANSACTION" | "MONTHLY" | "BOTH";
  currencyCode: string;
};

type Board = {
  limits: LimitRow[];
  reviews: ReviewRow[];
};

function reviewReason(row: ReviewRow): string {
  if (row.trigger === "BOTH") {
    return "Per transaction and monthly cap";
  }
  if (row.trigger === "MONTHLY") {
    return "Monthly cap";
  }
  return "Per transaction";
}

function reviewDetail(row: ReviewRow): string {
  const amount = formatMinor(row.principalMinor, row.currencyCode);
  const perTransaction = `The per-transaction amount is ${formatMinor(row.limitMinor, row.currencyCode)}.`;
  if (row.trigger === "PER_TRANSACTION" || row.monthlyLimitMinor === null || row.priorMinor === null) {
    return `This transfer is ${amount}. ${perTransaction}`;
  }
  const projected = row.priorMinor + row.principalMinor;
  const month = `This month to ${row.countryName}, including this transfer, is ${formatMinor(projected, row.currencyCode)}. The monthly cap is ${formatMinor(row.monthlyLimitMinor, row.currencyCode)}.`;
  if (row.trigger === "MONTHLY") {
    return `${month} ${perTransaction}`;
  }
  return `This transfer is ${amount}. ${perTransaction} ${month}`;
}

const previewBoard: Board = {
  limits: [{ countryCode: "GB", countryName: "United Kingdom", limitMinor: 30000, monthlyLimitMinor: 100000, currencyCode: "USD" }],
  reviews: [
    {
      id: "preview-review",
      transferReference: "TRF-1001",
      senderName: "Amina Yusuf",
      receiverName: "John Kariuki",
      countryCode: "GB",
      countryName: "United Kingdom",
      principalMinor: 20000,
      limitMinor: 30000,
      monthlyLimitMinor: 100000,
      priorMinor: 90000,
      trigger: "MONTHLY",
      currencyCode: "USD",
    },
  ],
};

export default function RestrictedCountriesPage() {
  const session = useSession();
  const countries = useCountryCatalog(session.token);
  const [board, setBoard] = useState<Board | null>(entryPreview ? previewBoard : null);
  const [countryCode, setCountryCode] = useState("GB");
  const [amount, setAmount] = useState("");
  const [monthly, setMonthly] = useState("");
  const [reason, setReason] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  useEffect(() => {
    if (countries.length > 0 && !countries.some((country) => country.code === countryCode)) {
      setCountryCode(countries[0]?.code ?? "");
    }
  }, [countries, countryCode]);

  useEffect(() => {
    if (entryPreview || !session.token || !readMembershipId()) {
      return;
    }
    void load();
  }, [session.token]);

  async function load(): Promise<void> {
    const result = await apiRequest<Board>("/agent/destination-limits", session.token, { headers: headers() });
    if (!result.ok) {
      setError(result.message ?? "Restricted countries could not be loaded.");
      return;
    }
    setBoard(result.data);
    setError("");
  }

  async function save(): Promise<void> {
    const limitMinor = dollarsToMinor(amount);
    const monthlyLimitMinor = monthly.trim().length === 0 ? null : dollarsToMinor(monthly);
    if (limitMinor === undefined || limitMinor <= 0) {
      setError("Enter a per-transaction amount greater than zero, with up to two decimal places.");
      return;
    }
    if (monthly.trim().length > 0 && (monthlyLimitMinor == null || monthlyLimitMinor <= 0)) {
      setError("Enter a monthly cap greater than zero, or leave it blank.");
      return;
    }
    setPending(true);
    setNotice("");
    setError("");
    if (entryPreview) {
      setPending(false);
      setNotice("This preview does not save a limit.");
      return;
    }
    const result = await apiRequest<Board>("/agent/destination-limits", session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ countryCode, limitMinor, monthlyLimitMinor }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message ?? "The limit could not be saved.");
      return;
    }
    setBoard(result.data);
    setAmount("");
    setMonthly("");
    const savedMonthly = typeof monthlyLimitMinor === "number" ? monthlyLimitMinor : null;
    const monthText = savedMonthly === null
      ? "There is no monthly cap."
      : `The monthly cap for this destination is ${formatMinor(savedMonthly, "USD")}.`;
    setNotice(`Saved. A send to ${countryCode} above ${formatMinor(limitMinor, "USD")} waits for approval. ${monthText} A send to another country is outside this rule. This does not move money.`);
  }

  async function remove(code: string): Promise<void> {
    setPending(true);
    setNotice("");
    setError("");
    if (entryPreview) {
      setPending(false);
      setNotice("This preview does not remove a country.");
      return;
    }
    const result = await apiRequest<Board>(`/agent/destination-limits/${code}`, session.token, {
      method: "DELETE",
      headers: headers(),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message ?? "The country could not be removed.");
      return;
    }
    setBoard(result.data);
    setNotice(`${code} is no longer restricted. Transfers already waiting still need a decision.`);
  }

  async function decide(action: "APPROVE" | "REJECT"): Promise<void> {
    const review = board?.reviews.find((item) => item.id === selectedId);
    if (!review) {
      setError("Choose a transfer that is waiting.");
      return;
    }
    if (reason.trim().length === 0) {
      setError("Enter a reason.");
      return;
    }
    setPending(true);
    setNotice("");
    setError("");
    if (entryPreview) {
      setPending(false);
      setNotice("This preview does not decide a transfer.");
      return;
    }
    const result = await apiRequest<{ notice: string }>(`/agent/destination-limits/reviews/${review.id}`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ action, reason: reason.trim() }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message ?? (result.error === "forbidden"
        ? "The person who sent this transfer cannot approve or reject it."
        : "The decision could not be saved."));
      return;
    }
    setReason("");
    setSelectedId("");
    setNotice(result.data.notice);
    await load();
  }

  const selected = board?.reviews.find((item) => item.id === selectedId) ?? null;

  return (
    <FormPage
      header={
        <PageHeader
          title="Restricted countries"
          description="Choose the country the money is sent to. Set the amount per transaction, and a monthly cap when you want one. A send over either amount waits here. A send to another country is outside this rule. Approval is not payment, and neither amount moves money."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {!board ? <p className="ui-loading" role="status">Loading restricted countries.</p> : null}
      <div className="ui-form">
        <label>
          Country
          <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
            {countries.length === 0 ? <option value="">No country is listed yet</option> : null}
            {countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Amount per transaction (USD)
          <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="300" />
        </label>
        <label>
          Monthly cap for this destination (USD)
          <input value={monthly} onChange={(event) => setMonthly(event.target.value)} inputMode="decimal" placeholder="1000" />
        </label>
        <Button pending={pending} onClick={() => void save()} disabled={countries.length === 0}>
          Save limit
        </Button>
      </div>
      {board && board.limits.length === 0 ? (
        <EmptyState title="No restricted countries" description="A destination with no limit can be sent without this review." />
      ) : null}
      {board && board.limits.length > 0 ? (
        <DataTable
          caption="Destination limits"
          columns={[
            { key: "country", header: "Country" },
            { key: "limit", header: "Per transaction", align: "end" },
            { key: "monthly", header: "Monthly cap", align: "end" },
            { key: "action", header: "Action" },
          ]}
          rows={board.limits.map((row) => ({
            id: row.countryCode,
            cells: {
              country: `${row.countryName} (${row.countryCode})`,
              limit: formatMinor(row.limitMinor, row.currencyCode),
              monthly: row.monthlyLimitMinor === null ? "None" : formatMinor(row.monthlyLimitMinor, row.currencyCode),
              action: (
                <Button variant="secondary" pending={pending} onClick={() => void remove(row.countryCode)}>
                  Remove
                </Button>
              ),
            },
          }))}
        />
      ) : null}
      <h2>Waiting for approval</h2>
      {board && board.reviews.length === 0 ? (
        <EmptyState title="Nothing waiting" description="A send above a saved limit appears here for this main agent." />
      ) : null}
      {board && board.reviews.length > 0 ? (
        <DataTable
          caption="Transfers over a destination limit"
          columns={[
            { key: "reference", header: "Transfer" },
            { key: "sender", header: "Sender" },
            { key: "receiver", header: "Receiver" },
            { key: "country", header: "Country" },
            { key: "amount", header: "Amount", align: "end" },
            { key: "reason", header: "Reason" },
          ]}
          rows={board.reviews.map((row) => ({
            id: row.id,
            selected: row.id === selectedId,
            onSelect: () => setSelectedId(row.id),
            cells: {
              reference: row.transferReference,
              sender: row.senderName,
              receiver: row.receiverName,
              country: row.countryName,
              amount: formatMinor(row.principalMinor, row.currencyCode),
              reason: reviewReason(row),
            },
          }))}
        />
      ) : null}
      {selected ? (
        <div className="ui-form">
          <p>
            {selected.transferReference} sends {formatMinor(selected.principalMinor, selected.currencyCode)} to {selected.countryName}.
            {" "}
            {reviewDetail(selected)}
          </p>
          <label>
            Reason
            <input value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <Button pending={pending} onClick={() => void decide("APPROVE")}>Approve</Button>
          <Button variant="secondary" pending={pending} onClick={() => void decide("REJECT")}>Reject</Button>
        </div>
      ) : null}
    </FormPage>
  );
}
