"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useSession } from "../lib/session";

const links = [
  ["Desk", "/desk"],
  ["Serve a customer", "/desk/customers"],
  ["New transfer", "/desk/transfers/new"],
  ["Payout", "/desk/payout"],
  ["Reconciliation", "/desk/reconciliation"],
  ["Funding", "/desk/funding"],
  ["Controls", "/desk/controls"],
] as const;

export function DeskShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const roles = session.principal
    ? [
        ...session.principal.platformRoles,
        ...session.principal.memberships.map((membership) => membership.role),
      ]
    : [];

  return (
    <div className="desk">
      <header className="topbar">
        <div>
          <p className="eyebrow">Operator desk</p>
          <strong>{roles.length > 0 ? roles.join(" · ") : "Signed out"}</strong>
        </div>
        <button type="button" onClick={session.signOut}>
          Sign out
        </button>
      </header>
      <nav>
        {links.map(([label, href]) => (
          <Link key={href} href={href}>
            {label}
          </Link>
        ))}
      </nav>
      {session.error ? <p className="error">{session.error}</p> : null}
      {children}
    </div>
  );
}
