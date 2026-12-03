"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest, formatMinor } from "../../lib/api";
import { useSessionToken } from "../../lib/use-session-token";

type QueueItem = {
  id: string;
  transferReference: string;
  status: string;
  providerResolution: string;
  amountMinor: number;
  currency: string;
};

export default function ReconciliationPage() {
  const token = useSessionToken();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      return;
    }
    void apiRequest<QueueItem[]>("/reconciliation/transfers", token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setItems(result.data);
      setError("");
    });
  }, [token]);

  return (
    <section>
      <h1>Reconciliation</h1>
      <p>Submitted transfers that are still waiting, including provider timeouts. A timeout is not a failure.</p>
      <details>
        <summary>Holds and payouts</summary>
        <p>
          Reconciliation lists breaks. It does not release a hold or submit a payout. A provider timeout stays
          unresolved until a callback settles it.
        </p>
      </details>
      {error ? <p className="error">{error}</p> : null}
      {!error && items.length === 0 ? <p>No unresolved transfers.</p> : null}
      <ul className="plain">
        {items.map((item) => (
          <li key={item.id}>
            <Link href={`/desk/transfers/${item.id}`}>{item.transferReference}</Link>
            {" · "}
            {formatMinor(item.amountMinor, item.currency)} · {item.providerResolution}
          </li>
        ))}
      </ul>
    </section>
  );
}
