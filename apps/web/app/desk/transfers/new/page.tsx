"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiRequest, idempotencyKey } from "../../../lib/api";
import { useSessionToken } from "../../../lib/use-session-token";

export default function NewTransferPage() {
  const token = useSessionToken();
  const router = useRouter();
  const [senderCustomerId, setSenderCustomerId] = useState("");
  const [receiverCustomerId, setReceiverCustomerId] = useState("");
  const [source, setSource] = useState("");
  const [fee, setFee] = useState("0");
  const [error, setError] = useState("");

  async function create(event: FormEvent) {
    event.preventDefault();
    const result = await apiRequest<{ id: string }>("/transfers", token, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey() },
      body: JSON.stringify({
        senderCustomerId,
        receiverCustomerId,
        sourceAmountMinor: Number(source),
        feeMinor: Number(fee),
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.push(`/desk/transfers/${result.data.id}`);
  }

  return (
    <section>
      <h1>New transfer</h1>
      <p>A draft is not history. Commit is the step that records that you sent it.</p>
      <form onSubmit={create}>
        <label>
          Sender customer id
          <input value={senderCustomerId} onChange={(event) => setSenderCustomerId(event.target.value)} required />
        </label>
        <label>
          Receiver customer id
          <input value={receiverCustomerId} onChange={(event) => setReceiverCustomerId(event.target.value)} required />
        </label>
        <label>
          Source amount in minor units
          <input value={source} onChange={(event) => setSource(event.target.value)} inputMode="numeric" required />
        </label>
        <label>
          Fee in minor units
          <input value={fee} onChange={(event) => setFee(event.target.value)} inputMode="numeric" required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={!token}>
          Save draft
        </button>
      </form>
    </section>
  );
}
