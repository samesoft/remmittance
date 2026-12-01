"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useSession } from "../lib/session";
import { readMembershipId } from "../lib/workspace";

type Handled = { transfers: Array<{ id: string; transferReference: string }> };

export default function DeskPage() {
  const session = useSession();
  const [transfers, setTransfers] = useState<Handled["transfers"]>([]);
  const [error, setError] = useState("");
  const selected = session.principal?.memberships.find((membership) => membership.id === readMembershipId());
  const operatorWorkspace = selected?.role === "OPERATOR" ? selected.id : "";

  useEffect(() => {
    if (!session.token || !session.principal) {
      return;
    }
    if (session.principal.memberships.length > 1 && !operatorWorkspace) {
      return;
    }
    const path = operatorWorkspace ? `/me/transfers?membershipId=${operatorWorkspace}` : "/me/transfers";
    void apiRequest<Handled>(path, session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTransfers(result.data.transfers);
      setError("");
    });
  }, [session.token, session.principal, operatorWorkspace]);

  return (
    <section>
      <h1>Your transfers</h1>
      <p>This list is the transfers you personally handled. It is not the branch book.</p>
      {error ? <p className="error">{error}</p> : null}
      {!error && transfers.length === 0 ? <p>No handled transfers yet.</p> : null}
      <ul className="plain">
        {transfers.map((transfer) => (
          <li key={transfer.id}>
            <Link href={`/desk/transfers/${transfer.id}`}>{transfer.transferReference}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
