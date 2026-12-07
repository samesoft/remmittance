"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor, idempotencyKey } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { LoadingState } from "../../ui/states";
import { useSaveLock } from "../../ui/use-save-lock";

type NamedAgent = { id: string; name: string };

type Figures = {
  currencyCode: string;
  approvedCreditMinor: string;
  prepaidMinor: string;
  mainAvailableMinor: string;
};

export default function FundingPage() {
  const session = useSession();
  const finance = session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const [agents, setAgents] = useState<NamedAgent[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [figures, setFigures] = useState<Figures | null>(null);
  const [credit, setCredit] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const saveLock = useSaveLock();

  useEffect(() => {
    if (!session.token || !finance) {
      return;
    }
    const memberships = session.principal?.memberships ?? [];
    void apiRequest<{ mainAgents: Array<{ id: string; code: string; name: string }> }>("/main-agents", session.token).then(
      (result) => {
        setAgentsLoaded(true);
        const listed = result.ok
          ? result.data.mainAgents.map((agent) => ({ id: agent.id, name: agent.name.trim() || agent.code.trim() }))
          : memberships.map((membership) => ({ id: membership.mainAgentId, name: membership.businessName.trim() }));
        const unique = [...new Map(listed.filter((agent) => agent.name).map((agent) => [agent.id, agent])).values()];
        setAgents(unique);
        setTenantId((current) => {
          if (unique.some((agent) => agent.id === current)) {
            return current;
          }
          const workspaceId = readMembershipId();
          const preferred = memberships.find((membership) => membership.id === workspaceId)?.mainAgentId;
          const firstMembership = memberships[0]?.mainAgentId;
          return unique.find((agent) => agent.id === preferred)?.id ?? unique.find((agent) => agent.id === firstMembership)?.id ?? unique[0]?.id ?? "";
        });
      },
    );
  }, [session.token, session.principal, finance]);

  useEffect(() => {
    if (!session.token || !finance || !tenantId) {
      return;
    }
    let cancel = false;
    void apiRequest<{ figures: Figures }>(`/main-agents/${tenantId}/funding`, session.token).then((result) => {
      if (cancel) {
        return;
      }
      setFigures(result.ok ? result.data.figures : null);
    });
    return () => {
      cancel = true;
    };
  }, [session.token, finance, tenantId, notice]);

  function money(minor: string): string {
    return formatMinor(Number(minor), figures?.currencyCode ?? "USD");
  }

  async function saveCredit(event: FormEvent) {
    event.preventDefault();
    if (!tenantId || !agents.some((agent) => agent.id === tenantId)) {
      setError("Choose a main agent by name.");
      return;
    }
    const amountMinor = dollarsToMinor(credit);
    if (amountMinor === undefined) {
      setError("Enter a credit limit in dollars and cents.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest(`/main-agents/${tenantId}/funding-facility`, session.token, {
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
    }, "credit");
  }

  async function recordDeposit(event: FormEvent) {
    event.preventDefault();
    if (!tenantId || !agents.some((agent) => agent.id === tenantId)) {
      setError("Choose a main agent by name.");
      return;
    }
    const amountMinor = dollarsToMinor(amount);
    if (amountMinor === undefined || amountMinor <= 0) {
      setError("Enter a deposit amount in dollars and cents.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest(`/adjustments`, session.token, {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey() },
        body: JSON.stringify({
          mainAgentId: tenantId,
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
      setNotice("Deposit recorded. The prepaid balance includes this amount.");
      setError("");
      setAmount("");
      setReference("");
    }, "deposit");
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Funding"
          description="Set this main agent's approved credit and record a prepaid deposit. The deposit posts to the prepaid balance. It does not wait for Financial controls."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {finance && !agentsLoaded && !error ? <LoadingState label="Loading main agents." /> : null}
      {finance ? (
        <>
          <div className="ui-form">
            <label>
              Main agent
              {agents.length > 0 ? (
                <select value={tenantId} onChange={(event) => setTenantId(event.target.value)} required>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input value="" placeholder="Name unavailable" readOnly />
              )}
            </label>
          </div>
          {figures ? (
            <p className="hint">
              Approved credit {money(figures.approvedCreditMinor)}. Prepaid {money(figures.prepaidMinor)}. Available{" "}
              {money(figures.mainAvailableMinor)}.
            </p>
          ) : null}
          <form className="ui-form" onSubmit={(event) => void saveCredit(event)}>
            <label>
              Approved credit limit in USD
              <input value={credit} onChange={(event) => setCredit(event.target.value)} inputMode="decimal" required />
            </label>
            <p className="hint">This ceiling does not post a deposit or add prepaid money.</p>
            <Button type="submit" pending={saveLock.busy("credit")} disabled={!tenantId || saveLock.pending}>
              {saveLock.busy("credit") ? "Saving..." : "Save credit limit"}
            </Button>
          </form>
          <form className="ui-form" onSubmit={(event) => void recordDeposit(event)}>
            <label>
              Amount in USD
              <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" required />
            </label>
            <label>
              Receipt reference
              <input value={reference} onChange={(event) => setReference(event.target.value)} required />
            </label>
            <p className="hint">A deposit increases prepaid only. It does not raise a branch cap or create a second pool of money.</p>
            <Button type="submit" pending={saveLock.busy("deposit")} disabled={!tenantId || saveLock.pending}>
              {saveLock.busy("deposit") ? "Saving..." : "Record deposit"}
            </Button>
          </form>
        </>
      ) : (
        <p>Approved credit and prepaid deposits stay with platform finance.</p>
      )}
    </FormPage>
  );
}
