"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest, useSessionToken } from "../lib/use-session-token";

type Handled = { transfers: Array<{ id: string; transferReference: string }> };

export default function DeskPage() {
  const token = useSessionToken();
  const [transfers, setTransfers] = useState<Handled["transfers"]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      return;
    }
    void apiRequest<Handled>("/me/transfers", token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTransfers(result.data.transfers);
      setError("");
    });
  }, [token]);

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
