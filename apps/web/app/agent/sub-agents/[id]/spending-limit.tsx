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
    setFigures(result.data.figures);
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
      body: JSON.stringify({ amountMinor, currencyCode: "USD" }),
    });
    if (!result.ok) {
      setError(
        result.error === "over_allocation"
          ? "That limit would assign more than the main agent's prepaid balance plus approved credit."
          : result.error,
      );
      return;
    }
    setAmount("");
    await load();
  }

  return (
    <section>
      <h2>Spending limit</h2>
      <p>
        Give this branch part of the main agent's credit. The branch limits together cannot exceed the prepaid balance plus the approved credit. This does not add money.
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
      <p className="hint">A new branch cannot spend until this cap is configured. Zero means the branch cannot spend.</p>
      <form onSubmit={save}>
        <label>
          Cap in USD
          <input value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <button type="submit">Save spending limit</button>
      </form>
    </section>
  );
}
