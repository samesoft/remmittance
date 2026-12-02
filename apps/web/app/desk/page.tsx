"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useSession } from "../lib/session";
import { readMembershipId, subscribeMembership } from "../lib/workspace";
import { DashboardScreen } from "../ui/dashboard-screen";
import { LoadingState } from "../ui/states";

type Handled = { transfers: Array<{ id: string; transferReference: string }> };

export default function DeskPage() {
  const session = useSession();
  const [membershipId, setMembershipId] = useState("");

  useEffect(() => {
    setMembershipId(readMembershipId());
    return subscribeMembership(() => setMembershipId(readMembershipId()));
  }, []);

  const selected = session.principal?.memberships.find((membership) => membership.id === membershipId);
  if (!membershipId) {
    return <LoadingState label="Loading the dashboard." />;
  }
  if (selected?.role === "OPERATOR") {
    return <DashboardScreen />;
  }
  if (selected && selected.role !== "DOCUMENT_REVIEWER") {
    return <LoadingState label="Opening the workspace." />;
  }
  return <HandledTransfers />;
}

function HandledTransfers() {
  const session = useSession();
  const [transfers, setTransfers] = useState<Handled["transfers"]>([]);
  const [error, setError] = useState("");
  const [membershipId, setMembershipId] = useState("");

  useEffect(() => {
    setMembershipId(readMembershipId());
    return subscribeMembership(() => setMembershipId(readMembershipId()));
  }, []);

  useEffect(() => {
    if (!session.token || !session.principal) {
      return;
    }
    const selected = session.principal.memberships.find((membership) => membership.id === membershipId);
    if (session.principal.memberships.length > 1 && selected?.role !== "OPERATOR") {
      setTransfers([]);
      return;
    }
    const path = selected?.role === "OPERATOR" ? `/me/transfers?membershipId=${selected.id}` : "/me/transfers";
    let cancel = false;
    setTransfers([]);
    void apiRequest<Handled>(path, session.token).then((result) => {
      if (cancel) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        setTransfers([]);
        return;
      }
      setTransfers(result.data.transfers);
      setError("");
    });
    return () => {
      cancel = true;
    };
  }, [session.token, session.principal, membershipId]);

  return (
    <section>
      <h1>Your transfers</h1>
      <p>This list is the transfers you personally handled. It is not the branch book.</p>
      {error ? <p className="error">Unable to load</p> : null}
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
