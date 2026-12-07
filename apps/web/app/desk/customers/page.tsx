"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { saveControl } from "../../ui/save-lock";
import { useSaveLock } from "../../ui/use-save-lock";
import { useSessionToken } from "../../lib/use-session-token";

export default function ServeCustomerPage() {
  const token = useSessionToken();
  const router = useRouter();
  const [purpose, setPurpose] = useState<"SEND" | "PAYOUT">("SEND");
  const [e164, setE164] = useState("");
  const [givenName, setGivenName] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const saveLock = useSaveLock();

  async function start(event: FormEvent) {
    event.preventDefault();
    setError("");
    await saveLock.run(async () => {
    const result = await apiRequest<{ id: string }>("/customer-verification-sessions", token, {
      method: "POST",
      body: JSON.stringify({ purpose, e164, givenName, familyName }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSessionId(result.data.id);
    setMessage("Session started. A phone match is not access to a profile.");
    }, "start");
  }

  async function decide(decision: "create" | "reuse") {
    setError("");
    await saveLock.run(async () => {
    const result = await apiRequest<{ customerId: string; customerReference: string }>(
      `/customer-verification-sessions/${sessionId}/fake-decision`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          decision,
          customerReference: decision === "reuse" ? reference : undefined,
        }),
      },
    );
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.push(`/desk/customers/${result.data.customerId}`);
    }, "decide");
  }

  return (
    <section>
      <h1>Serve a customer</h1>
      <p>Start a verification session for one person. This screen does not list the tenant directory.</p>
      <form onSubmit={start}>
        <label>
          Purpose
          <select value={purpose} onChange={(event) => setPurpose(event.target.value as "SEND" | "PAYOUT")}>
            <option value="SEND">Send</option>
            <option value="PAYOUT">Payout</option>
          </select>
        </label>
        <label>
          Mobile number
          <input value={e164} onChange={(event) => setE164(event.target.value)} placeholder="+15551230001" required />
        </label>
        <label>
          Given name
          <input value={givenName} onChange={(event) => setGivenName(event.target.value)} required />
        </label>
        <label>
          Family name
          <input value={familyName} onChange={(event) => setFamilyName(event.target.value)} required />
        </label>
        <button type="submit" {...saveControl(saveLock.busy("start"), !token || saveLock.pending)}>
          {saveLock.busy("start") ? "Saving..." : "Start session"}
        </button>
      </form>
      {sessionId ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void decide(reference ? "reuse" : "create");
          }}
        >
          <p>{message}</p>
          <label>
            Existing customer reference
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Leave empty to create a new customer"
            />
          </label>
          <button type="submit" {...saveControl(saveLock.busy("decide"), saveLock.pending)}>
            {saveLock.busy("decide") ? "Saving..." : "Approve with the development verifier"}
          </button>
          <p className="hint">The API refuses this approval in production.</p>
        </form>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
