"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { readMembershipId, saveMembershipId } from "../lib/workspace";
import { useSession } from "../lib/session";
import { LoadingState } from "../ui/states";

const roles = ["MAIN_ADMIN", "MAIN_AGENT_ADMIN"] as const;

export function AgentShell({ children }: { children: ReactNode }) {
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
          <p className="eyebrow">Main agent</p>
          <strong>{matches.length > 0 ? "Main-agent administrator" : "Signed in"}</strong>
        </div>
        <button type="button" onClick={session.signOut}>
          Sign out
        </button>
      </header>
      <nav>
        <Link href="/agent/sub-agents">Sub-agents</Link>
        <Link href="/agent/legal-profile">Legal profile & documents</Link>
        <Link href="/desk">Desk</Link>
      </nav>
      {session.error ? <p className="error">{session.error}</p> : null}
      {loading ? <LoadingState label="Loading the session." /> : null}
      {!loading && matches.length === 0 ? <p>This screen is limited to a main-agent administrator.</p> : null}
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
            <option value="">Choose a main agent</option>
            {matches.map((membership) => (
              <option key={membership.id} value={membership.id}>
                {membership.mainAgentId}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {matches.length > 0 && membershipId ? children : null}
    </div>
  );
}
