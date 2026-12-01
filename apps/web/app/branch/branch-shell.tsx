"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { readMembershipId, saveMembershipId } from "../lib/workspace";
import { useSession } from "../lib/session";

const roles = ["BRANCH_ADMIN", "SUB_AGENT_ADMIN"] as const;

export function BranchShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const matches =
    session.principal?.memberships.filter((membership) =>
      roles.includes(membership.role as (typeof roles)[number]),
    ) ?? [];
  const [membershipId, setMembershipId] = useState("");
  const loading = session.token.length > 0 && !session.principal && session.error.length === 0;

  useEffect(() => {
    const saved = readMembershipId();
    const selected = matches.find((membership) => membership.id === saved);
    const only = matches.length === 1 ? matches[0] : undefined;
    const next = selected?.id ?? only?.id ?? "";
    if (next !== saved) {
      saveMembershipId(next);
    }
    setMembershipId(next);
  }, [session.principal]);

  if (!loading && matches.length === 0) {
    return (
      <main>
        <h1>Access denied</h1>
        <button type="button" onClick={session.signOut}>
          Sign out
        </button>
      </main>
    );
  }

  return (
    <div className="desk">
      <header className="topbar">
        <div>
          <p className="eyebrow">Branch</p>
          <strong>{matches.length > 0 ? "Branch administrator" : "Signed in"}</strong>
        </div>
        <button type="button" onClick={session.signOut}>
          Sign out
        </button>
      </header>
      <nav>
        <Link href="/branch/users">Users</Link>
        <Link href="/branch/legal-profile">Legal profile & documents</Link>
        <Link href="/desk">Desk</Link>
      </nav>
      {matches.length > 1 ? (
        <label>
          Workspace
          <select
            value={membershipId}
            onChange={(event) => {
              saveMembershipId(event.target.value);
              setMembershipId(event.target.value);
            }}
          >
            <option value="">Choose a branch</option>
            {matches.map((membership) => (
              <option key={membership.id} value={membership.id}>
                {membership.subAgentId}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {!loading && matches.length === 0 ? <p>This screen is limited to a branch administrator.</p> : null}
      {matches.length > 0 && membershipId ? children : null}
    </div>
  );
}
