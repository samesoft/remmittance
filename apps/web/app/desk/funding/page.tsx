"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, idempotencyKey } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";

type NamedAgent = { id: string; name: string };

export default function FundingPage() {
  const session = useSession();
  const finance = session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const [agents, setAgents] = useState<NamedAgent[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!session.token || !finance) {
      return;
    }
    const memberships = session.principal?.memberships ?? [];
    void apiRequest<{ mainAgents: Array<{ id: string; code: string; name: string }> }>("/main-agents", session.token).then(
      (result) => {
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

  async function topUp(event: FormEvent) {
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
    setNotice("Deposit proposed. A different platform finance user approves it on Controls before the ledger posts.");
    setError("");
    setAmount("");
    setReference("");
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Funding"
          description="Record a prepaid deposit for a main agent. The proposal does not move money until a different platform finance user approves it on Controls."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {finance ? (
        <form className="ui-form" onSubmit={(event) => void topUp(event)}>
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
          <label>
            Amount in USD
            <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" required />
          </label>
          <label>
            Receipt reference
            <input value={reference} onChange={(event) => setReference(event.target.value)} required />
          </label>
          <p className="hint">A deposit increases prepaid only. It does not raise a branch cap or create a second pool of money.</p>
          <Button type="submit" disabled={!tenantId}>
            Propose deposit
          </Button>
        </form>
      ) : (
        <p>Prepaid deposits stay with platform finance.</p>
      )}
    </FormPage>
  );
}
