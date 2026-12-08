"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { apiRequest } from "../lib/api";
import { startFreshTransfer } from "../lib/counter-transfer";
import { AccountMenu } from "../ui/account-menu";
import { canOpenOrganization, workspaceChoices } from "../lib/staff-session";
import { useSession } from "../lib/session";
import { readMembershipId, readWorkspaceId, saveMembershipId, subscribeWorkspace } from "../lib/workspace";

const roleLabels: Record<string, string> = {
  OPERATOR: "Operator",
  DOCUMENT_REVIEWER: "Document reviewer",
  MAIN_ADMIN: "Main-agent administrator",
  MAIN_AGENT_ADMIN: "Main-agent administrator",
  BRANCH_ADMIN: "Branch administrator",
  SUB_AGENT_ADMIN: "Branch administrator",
};

const operatorLinks = [
  ["Desk", "/desk"],
  ["New transfer", "/desk/transfers/new"],
  ["Today's transfers", "/desk/transfers/report"],
  ["Unpaid", "/desk/transfers/unpaid"],
  ["Register sender", "/desk/intake"],
  ["Payout", "/desk/payout"],
  ["Serve a customer", "/desk/customers"],
] as const;

type Workplace = {
  businessName: string;
  branchName: string;
  role: string;
  currencyCode: string | null;
  currencyExponent: number | null;
};

export function DeskShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const memberships = session.principal?.memberships ?? [];
  const [membershipId, setMembershipId] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [workplaces, setWorkplaces] = useState<Record<string, Workplace>>({});
  const selected = memberships.find((membership) => membership.id === membershipId);
  const role = selected?.role ?? "";

  useEffect(() => {
    const saved = readMembershipId();
    const current = memberships.find((membership) => membership.id === saved);
    const operator = memberships.find((membership) => membership.role === "OPERATOR");
    const only = memberships.length === 1 ? memberships[0] : undefined;
    const next = current?.id ?? operator?.id ?? only?.id ?? "";
    if (next !== saved) {
      saveMembershipId(next);
    }
    setMembershipId(next);
  }, [session.principal]);

  useEffect(() => {
    setWorkspaceId(readWorkspaceId());
    return subscribeWorkspace(() => setWorkspaceId(readWorkspaceId()));
  }, []);

  useEffect(() => {
    if (!session.token || memberships.length === 0) {
      setWorkplaces({});
      return;
    }
    void Promise.all(
      memberships.map(async (membership) => {
        const result = await apiRequest<Workplace>("/me/workplace", session.token, {
          headers: { "x-membership-id": membership.id },
        });
        return [membership.id, result.ok ? result.data : null] as const;
      }),
    ).then((rows) => {
      const next: Record<string, Workplace> = {};
      for (const [id, value] of rows) {
        if (value) {
          next[id] = value;
        }
      }
      setWorkplaces(next);
    });
  }, [session.token, session.principal]);

  const workplace = workplaces[membershipId];
  const roleLabel = roleLabels[role] ?? "Signed out";
  const heading = workplace ? `${workplace.branchName} · ${roleLabel}` : roleLabel;
  const fundingWorkspace =
    session.principal !== null &&
    workspaceChoices(session.principal).some((choice) => choice.kind === "funding" && choice.id === workspaceId);
  const links: ReadonlyArray<readonly [string, string]> = fundingWorkspace
    ? [
        ["Funding", "/desk/funding"],
        ["Reconciliation", "/desk/reconciliation"],
        ["Financial controls", "/desk/controls"],
      ]
    : role === "OPERATOR"
      ? operatorLinks
      : role === "DOCUMENT_REVIEWER"
        ? [
            ["Desk", "/desk"],
            ["Register sender", "/desk/intake"],
            ["Compliance", "/desk/compliance"],
            ["Case report", "/desk/compliance/report"],
          ]
        : role === "BRANCH_ADMIN" || role === "SUB_AGENT_ADMIN"
          ? [["Branch users", "/branch/users"]]
          : role === "MAIN_ADMIN" || role === "MAIN_AGENT_ADMIN"
            ? [
                ["Sub-agents", "/agent/sub-agents"],
                ["Users", "/agent/users"],
                ["Funding", "/desk/funding"],
                ["Reconciliation", "/desk/reconciliation"],
                ...(canOpenOrganization(session.principal) ? [["Organization", "/desk/organization"] as const] : []),
              ]
            : session.principal?.platformRoles.includes("PLATFORM_ADMIN")
              ? [["Platform", "/platform/company"]]
              : session.principal?.platformRoles.includes("PLATFORM_FINANCE")
                ? [
                    ["Funding", "/desk/funding"],
                    ["Reconciliation", "/desk/reconciliation"],
                    ["Financial controls", "/desk/controls"],
                  ]
                : session.principal?.platformRoles.includes("PLATFORM_COMPLIANCE")
                  ? [["Customer report", "/platform/customers"]]
                  : [];

  return (
    <div className="desk">
      <header className="topbar">
        <div>
          <p className="eyebrow">{workplace?.businessName ?? "Desk"}</p>
          <strong>{session.token ? heading : "Signed out"}</strong>
        </div>
        {session.principal ? (
          <AccountMenu
            principal={session.principal}
            roleLabel={roleLabel === "Signed out" ? "Desk" : roleLabel}
            place={workplace?.branchName ?? ""}
            onSignOut={session.signOut}
            onSaved={() => session.refresh({ fresh: true })}
          />
        ) : (
          <button type="button" onClick={session.signOut}>
            Sign out
          </button>
        )}
      </header>
      <nav>
        {links.map(([label, href]) => (
          <Link
            key={href}
            href={href}
            onClick={() => {
              if (href === "/desk/transfers/new") {
                startFreshTransfer();
              }
            }}
          >
            {label}
          </Link>
        ))}
      </nav>
      {memberships.length > 1 ? (
        <label>
          Workspace
          <select
            value={membershipId}
            onChange={(event) => {
              saveMembershipId(event.target.value);
              setMembershipId(event.target.value);
            }}
          >
            <option value="">Choose a workspace</option>
            {memberships.map((membership) => {
              const place = workplaces[membership.id];
              const label = roleLabels[membership.role] ?? "Workspace";
              return (
                <option key={membership.id} value={membership.id}>
                  {place ? `${place.branchName} · ${label}` : label}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}
      {session.error ? <p className="error">{session.error}</p> : null}
      {children}
    </div>
  );
}
