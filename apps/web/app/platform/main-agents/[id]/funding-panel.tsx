"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor } from "../../../lib/api";
import { Button, ButtonLink, InlineAlert, StatusBadge } from "../../../ui/components";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";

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
}: {
  token: string;
  mainAgentId: string;
  finance: boolean;
}) {
  const [funding, setFunding] = useState<Funding | null>(null);
  const [credit, setCredit] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const saveLock = useSaveLock();

  async function load(): Promise<void> {
    const result = await apiRequest<Funding>(`/main-agents/${mainAgentId}/funding`, token);
    setLoaded(true);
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
    await saveLock.run(async () => {
      const result = await apiRequest(`/main-agents/${mainAgentId}/funding-facility`, token, {
        method: "PUT",
        body: JSON.stringify({ amountMinor, currencyCode: "USD" }),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice("Approved credit saved. This does not post a deposit.");
      setError("");
      setCredit("");
      await load();
    }, "credit");
  }

  const figures = funding
    ? [
        ["Currency", funding.figures.currencyCode],
        ["Approved credit", money(funding.figures.approvedCreditMinor)],
        ["Prepaid balance", money(funding.figures.prepaidMinor)],
        ["Drawn credit", money(funding.figures.drawnMinor)],
        ["Holds", money(funding.figures.openHoldsMinor)],
        ["Available funding", money(funding.figures.mainAvailableMinor)],
      ]
    : [];

  return (
    <div className="ui-funding">
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {!loaded && !error ? <LoadingState label="Loading funding." /> : null}
      {funding ? (
        <div className="ui-settings-split">
          <section className="ui-settings-card">
            <h2>Balances</h2>
            <dl className="ui-figure-grid">
              {figures.map(([label, value]) => (
                <div key={label} className={label === "Available funding" ? "is-wide" : undefined}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {finance ? (
              <form className="ui-form" onSubmit={(event) => void saveCredit(event)}>
                <label>
                  Approved credit limit in USD
                  <input value={credit} onChange={(event) => setCredit(event.target.value)} inputMode="decimal" required />
                </label>
                <Button type="submit" pending={saveLock.busy("credit")} disabled={saveLock.pending}>
                  {saveLock.busy("credit") ? "Saving..." : "Save credit limit"}
                </Button>
                <p className="hint">This ceiling does not post a deposit or add prepaid money.</p>
              </form>
            ) : (
              <p className="hint">The approved credit limit stays with platform finance.</p>
            )}
          </section>
          <section className="ui-settings-card">
            <h2>Readiness</h2>
            <ul className="ui-check-list">
              {checks.map(([key, label]) => (
                <li key={key}>
                  <span>{label}</span>
                  <StatusBadge tone={funding.readiness[key] ? "success" : "warning"}>
                    {funding.readiness[key] ? "Yes" : "No"}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
      <section className="ui-settings-card">
        <h2>Deposits</h2>
        <p className="hint">
          A prepaid deposit is recorded in Funding and posts then. Creating or opening a main agent does not take a deposit.
        </p>
        {finance ? <ButtonLink href="/desk/funding" variant="secondary">Record a deposit</ButtonLink> : null}
        {funding && funding.deposits.length > 0 ? (
          <table className="ui-table">
            <thead>
              <tr>
                <th>Amount</th>
                <th>Receipt</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {funding.deposits.map((deposit) => (
                <tr key={deposit.id}>
                  <td>{money(deposit.amountMinor)}</td>
                  <td>{deposit.reference || "No reference"}</td>
                  <td>{deposit.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </div>
  );
}
