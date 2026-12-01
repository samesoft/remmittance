"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor, idempotencyKey } from "../../../lib/api";

type Figures = {
  currencyCode: string;
  approvedCreditMinor: string;
  prepaidMinor: string;
  drawnMinor: string;
  openHoldsMinor: string;
  mainAvailableMinor: string;
};

type Deposit = {
  id: string;
  amountMinor: string;
  currencyCode: string;
  reference: string;
  status: string;
  proposedBy: string;
};

type Readiness = {
  companyProfileSaved: boolean;
  mainAgentActive: boolean;
  mainAdminAccepted: boolean;
  fundingAvailable: boolean;
  branchActiveAndCapConfigured: boolean;
  operatorMembershipActive: boolean;
};

type Funding = {
  figures: Figures;
  deposits: Deposit[];
  readiness: Readiness;
};

const checks: Array<[keyof Readiness, string]> = [
  ["companyProfileSaved", "Company profile saved"],
  ["mainAgentActive", "Main agent active"],
  ["mainAdminAccepted", "Main admin accepted"],
  ["fundingAvailable", "Funding available"],
  ["branchActiveAndCapConfigured", "Branch active and cap configured"],
  ["operatorMembershipActive", "Operator membership active"],
];

export function FundingPanel({
  token,
  mainAgentId,
  finance,
  appUserId,
}: {
  token: string;
  mainAgentId: string;
  finance: boolean;
  appUserId: string;
}) {
  const [funding, setFunding] = useState<Funding | null>(null);
  const [credit, setCredit] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load(): Promise<void> {
    const result = await apiRequest<Funding>(`/main-agents/${mainAgentId}/funding`, token);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setFunding(result.data);
    setError("");
  }

  useEffect(() => {
    void load();
  }, [token, mainAgentId]);

  function money(minor: string): string {
    return formatMinor(Number(minor), funding?.figures.currencyCode ?? "USD");
  }

  async function saveCredit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const amountMinor = dollarsToMinor(credit);
    if (amountMinor === undefined) {
      setError("Enter a credit limit in dollars and cents.");
      return;
    }
    const result = await apiRequest(`/main-agents/${mainAgentId}/funding-facility`, token, {
      method: "PUT",
      body: JSON.stringify({ amountMinor, currencyCode: "USD" }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Approved credit saved. This does not post a deposit.");
    setCredit("");
    await load();
  }

  async function recordDeposit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const amountMinor = dollarsToMinor(amount);
    if (amountMinor === undefined || amountMinor <= 0) {
      setError("Enter a deposit amount in dollars and cents.");
      return;
    }
    const result = await apiRequest<{ status: string }>("/adjustments", token, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey() },
      body: JSON.stringify({
        mainAgentId,
        kind: "PREPAID_TOPUP",
        amountMinor,
        currencyCode: "USD",
        reference,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Deposit proposed. A different platform finance user approves it before the ledger posts.");
    setAmount("");
    setReference("");
    await load();
  }

  async function approve(id: string): Promise<void> {
    const result = await apiRequest(`/adjustments/${id}/approval`, token, { method: "POST" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Deposit posted.");
    await load();
  }

  return (
    <div>
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
      {funding ? (
        <>
          <h2>Funding</h2>
          <table>
            <tbody>
              <tr>
                <th>Currency</th>
                <td>{funding.figures.currencyCode}</td>
              </tr>
              <tr>
                <th>Approved credit limit</th>
                <td>{money(funding.figures.approvedCreditMinor)}</td>
              </tr>
              <tr>
                <th>Prepaid balance</th>
                <td>{money(funding.figures.prepaidMinor)}</td>
              </tr>
              <tr>
                <th>Drawn credit</th>
                <td>{money(funding.figures.drawnMinor)}</td>
              </tr>
              <tr>
                <th>Holds</th>
                <td>{money(funding.figures.openHoldsMinor)}</td>
              </tr>
              <tr>
                <th>Available funding</th>
                <td>{money(funding.figures.mainAvailableMinor)}</td>
              </tr>
            </tbody>
          </table>
          <h2>Readiness</h2>
          <ul className="plain">
            {checks.map(([key, label]) => (
              <li key={key}>
                {label}: {funding.readiness[key] ? "Yes" : "No"}
              </li>
            ))}
          </ul>
          <h2>Deposits</h2>
          <p className="hint">A deposit is a financial transaction. It is not a field on the company profile.</p>
          {funding.deposits.length === 0 ? <p>No prepaid deposits yet.</p> : null}
          <ul className="plain">
            {funding.deposits.map((deposit) => (
              <li key={deposit.id}>
                {money(deposit.amountMinor)} · {deposit.reference || "No reference"} · {deposit.status}
                {finance && deposit.status === "PROPOSED" && deposit.proposedBy !== appUserId ? (
                  <button type="button" onClick={() => void approve(deposit.id)}>
                    Approve deposit
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {finance ? (
        <>
          <form onSubmit={saveCredit}>
            <fieldset>
              <legend>Approved credit limit</legend>
              <label>
                Amount in USD
                <input value={credit} onChange={(event) => setCredit(event.target.value)} required />
              </label>
              <button type="submit">Save credit limit</button>
            </fieldset>
          </form>
          <form onSubmit={recordDeposit}>
            <fieldset>
              <legend>Prepaid deposit</legend>
              <label>
                Amount in USD
                <input value={amount} onChange={(event) => setAmount(event.target.value)} required />
              </label>
              <label>
                Receipt reference
                <input value={reference} onChange={(event) => setReference(event.target.value)} required />
              </label>
              <button type="submit">Propose deposit</button>
            </fieldset>
          </form>
        </>
      ) : (
        <p>Credit limits and prepaid deposits stay with platform finance.</p>
      )}
    </div>
  );
}
