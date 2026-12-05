"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor } from "../../../lib/api";
import { readMembershipId } from "../../../lib/workspace";

type Figures = {
  currencyCode: string;
  branchCapMinor: string | null;
  branchUsageMinor: string | null;
  branchHoldsMinor: string | null;
  branchHeadroomMinor: string | null;
  branchCapConfigured: boolean;
  mainAvailableMinor: string;
  approvedCreditMinor: string;
  prepaidMinor: string;
  givenMinor: string;
  assignedCapsMinor: string;
};

function capInput(figures: Figures): string {
  if (!figures.branchCapConfigured || figures.branchCapMinor === null || !/^\d+$/.test(figures.branchCapMinor)) {
    return "";
  }
  const padded = figures.branchCapMinor.padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

function saveError(error: string): string {
  if (error === "over_allocation") {
    return "That limit would assign more than the main agent's prepaid balance plus approved credit.";
  }
  if (error === "conflict") {
    return "That cap is below this branch's outstanding usage and holds, or below an operator cap in the branch.";
  }
  if (error === "inactive") {
    return "This branch or the main agent is not active, so the cap cannot be changed.";
  }
  if (error === "forbidden") {
    return "Only a main-agent administrator for this agent can change the cap.";
  }
  return "The spending limit could not be saved.";
}

export function SpendingLimit({ token, subAgentId }: { token: string; subAgentId: string }) {
  const [figures, setFigures] = useState<Figures | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");

  async function load(): Promise<void> {
    const result = await apiRequest<{ figures: Figures }>(`/sub-agents/${subAgentId}/funding`, token, {
      headers: { "x-membership-id": readMembershipId() },
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const next = result.data.figures;
    setFigures(next);
    setAmount((current) => (current.trim().length > 0 ? current : capInput(next)));
    setError("");
  }

  useEffect(() => {
    if (token) {
      void load();
    }
  }, [token, subAgentId]);

  function money(minor: string | null): string {
    if (minor === null) {
      return "Not configured";
    }
    return formatMinor(Number(minor), figures?.currencyCode ?? "USD");
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const amountMinor = dollarsToMinor(amount);
    if (amountMinor === undefined) {
      setError("Enter a cap in dollars and cents. Use 0 for an intentional zero cap.");
      return;
    }
    const result = await apiRequest(`/sub-agents/${subAgentId}/limit`, token, {
      method: "PUT",
      headers: { "x-membership-id": readMembershipId() },
      body: JSON.stringify({ amountMinor, currencyCode: "USD" }),
    });
    if (!result.ok) {
      setError(saveError(result.error));
      return;
    }
    await load();
  }

  return (
    <section>
      <h2>Spending limit</h2>
      <p>
        The cap is the most this branch can have outstanding. It is a share of this main agent's prepaid balance plus approved credit, and the shares together cannot exceed that amount. It does not add money or set any aside. The branch can send only while the amount due, the send amount plus the fee, still fits in the remaining headroom and in the main agent's available funding.
      </p>
      {error ? <p className="error">{error}</p> : null}
      {figures ? (
        <table>
          <tbody>
            <tr>
              <th>Branch cap</th>
              <td>{figures.branchCapConfigured ? money(figures.branchCapMinor) : "Not configured"}</td>
            </tr>
            <tr>
              <th>Outstanding usage</th>
              <td>{money(figures.branchUsageMinor)}</td>
            </tr>
            <tr>
              <th>Holds</th>
              <td>{money(figures.branchHoldsMinor)}</td>
            </tr>
            <tr>
              <th>Remaining headroom</th>
              <td>{figures.branchCapConfigured ? money(figures.branchHeadroomMinor) : "Not configured"}</td>
            </tr>
            <tr>
              <th>Approved credit</th>
              <td>{money(figures.approvedCreditMinor)}</td>
            </tr>
            <tr>
              <th>Prepaid</th>
              <td>{money(figures.prepaidMinor)}</td>
            </tr>
            <tr>
              <th>Assigned to branches</th>
              <td>{money(figures.assignedCapsMinor)}</td>
            </tr>
            <tr>
              <th>Left to assign</th>
              <td>{money(String(Number(figures.givenMinor) - Number(figures.assignedCapsMinor)))}</td>
            </tr>
            <tr>
              <th>Main-agent funding available</th>
              <td>{money(figures.mainAvailableMinor)}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      <p className="hint">A main-agent administrator changes this cap and saves it. Until a cap is saved, the branch cannot spend. Zero means the branch cannot spend. Enter dollars and cents, such as 2000.00.</p>
      <form onSubmit={save}>
        <label>
          Cap in USD
          <input value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <button type="submit">Save spending limit</button>
      </form>
    </section>
  );
}
