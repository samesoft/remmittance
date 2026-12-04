"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest, formatMinor } from "../../lib/api";
import { useSessionToken } from "../../lib/use-session-token";
import { EmptyState, InlineAlert, PageHeader } from "../../ui/components";
import { ListPage } from "../../ui/patterns";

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
    <ListPage
      header={
        <PageHeader
          title="Reconciliation"
          description="Submitted transfers that are still waiting, including provider timeouts. A timeout is not a failure."
        />
      }
    >
      <details>
        <summary>Holds and payouts</summary>
        <p>
          Reconciliation lists breaks. It does not release a hold or submit a payout. A provider timeout stays
          unresolved until a callback settles it.
        </p>
      </details>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!error && items.length === 0 ? (
        <EmptyState title="No unresolved transfers" description="Waiting transfers, including provider timeouts, appear here." />
      ) : null}
      {items.length > 0 ? (
        <ul className="plain">
          {items.map((item) => (
            <li key={item.id}>
              <Link href={`/desk/transfers/${item.id}`}>{item.transferReference}</Link>
              {" · "}
              {formatMinor(item.amountMinor, item.currency)} · {item.providerResolution}
            </li>
          ))}
        </ul>
      ) : null}
    </ListPage>
  );
}
