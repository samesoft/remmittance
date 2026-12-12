"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useSession } from "../lib/session";
import { LoadingState } from "../ui/states";

export function PlatformShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;
  const loading = session.token.length > 0 && session.principal === null && session.error.length === 0;

  if (!loading && !admin) {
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
          <p className="eyebrow">Platform</p>
          <strong>{admin ? "Platform admin" : "Signed in"}</strong>
        </div>
        <button type="button" onClick={session.signOut}>
          Sign out
        </button>
      </header>
      <nav>
        <Link href="/platform/company">Company</Link>
        <Link href="/platform/main-agents">Main agents</Link>
        <Link href="/platform/customers">Customer report</Link>
        <Link href="/platform/settings/customer-forms">Customer forms</Link>
        <Link href="/platform/settings/agent-requirements">Agent requirements</Link>
        <Link href="/platform/settings/local-issuer">Local issuer & printing</Link>
        <Link href="/platform/settings/countries">Add countries</Link>
        <Link href="/platform/settings/cities">Add cities</Link>
        <Link href="/platform/settings/sending-rules">Regional sending rules</Link>
        <Link href="/platform/settings/transfer-purposes">Transfer purposes</Link>
        <Link href="/desk">Desk</Link>
      </nav>
      {loading ? <LoadingState label="Loading the session." /> : null}
      {admin ? children : null}
    </div>
  );
}
