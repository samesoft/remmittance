"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, idempotencyKey } from "../../lib/api";
import { useSession } from "../../lib/session";

export default function FundingPage() {
  const session = useSession();
  const finance = session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const mainAgentId = session.principal?.memberships[0]?.mainAgentId ?? "";
  const [tenantId, setTenantId] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (mainAgentId) {
      setTenantId(mainAgentId);
    }
  }, [mainAgentId]);

  async function topUp(event: FormEvent) {
    event.preventDefault();
    const result = await apiRequest(`/adjustments`, session.token, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey() },
      body: JSON.stringify({
        mainAgentId: tenantId,
        kind: "PREPAID_TOPUP",
        amountMinor: Number(amount),
        currencyCode: "USD",
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Top-up proposed. A different platform finance user has to approve it before money moves.");
    setError("");
  }

  return (
    <section>
      <h1>Funding</h1>
      <p>
        A proposal does not move prepaid. Another platform finance user approves it on the controls screen. It
        does not raise a branch cap or create a second pool of money.
      </p>
      {finance ? (
        <form onSubmit={topUp}>
          <label>
            Main agent id
            <input value={tenantId} onChange={(event) => setTenantId(event.target.value)} required />
          </label>
          <label>
            Amount in minor units
            <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="numeric" required />
          </label>
          <button type="submit">Propose top-up</button>
          <label>
            Receipt reference
            <input value={reference} onChange={(event) => setReference(event.target.value)} />
          </label>
        </form>
      ) : (
        <p>Top-up stays with platform finance. Your signed-in roles do not include it.</p>
      )}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="hint">{notice}</p> : null}
    </section>
  );
}
