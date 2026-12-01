import type { Principal } from "../lib/api";
import { workspaceChoices, type WorkspaceChoice } from "../lib/staff-session";

export type NavTask = {
  href: string;
  label: string;
};

const tasks: Record<WorkspaceChoice["kind"], NavTask[]> = {
  organization: [
    { href: "/platform/company", label: "Company" },
    { href: "/platform/main-agents", label: "Main agents" },
    { href: "/platform/settings/customer-forms", label: "Customer forms" },
    { href: "/platform/settings/agent-requirements", label: "Agent requirements" },
    { href: "/platform/settings/local-issuer", label: "Local issuer & printing" },
    { href: "/platform/settings/sending-rules", label: "Regional sending rules" },
    { href: "/platform/settings/transfer-purposes", label: "Transfer purposes" },
  ],
  "main-agent": [
    { href: "/agent/sub-agents", label: "Sub-agents" },
    { href: "/agent/legal-profile", label: "Legal profile & documents" },
    { href: "/desk/funding", label: "Funding" },
    { href: "/desk/reconciliation", label: "Reconciliation" },
    { href: "/desk/controls", label: "Controls" },
    { href: "/desk/organization", label: "Organization" },
  ],
  branch: [
    { href: "/branch/users", label: "Users" },
    { href: "/branch/legal-profile", label: "Legal profile & documents" },
  ],
  operator: [
    { href: "/desk", label: "Desk" },
    { href: "/desk/transfers/new", label: "New transfer" },
    { href: "/desk/intake", label: "Customer intake" },
    { href: "/desk/payout", label: "Payout" },
    { href: "/desk/customers", label: "Serve a customer" },
  ],
  review: [
    { href: "/desk", label: "Desk" },
    { href: "/desk/intake", label: "Customer intake" },
    { href: "/desk/compliance", label: "Compliance" },
  ],
  funding: [
    { href: "/desk/funding", label: "Funding" },
    { href: "/desk/reconciliation", label: "Reconciliation" },
    { href: "/desk/controls", label: "Controls" },
  ],
};

export function tasksForWorkspace(choice: WorkspaceChoice): NavTask[] {
  return tasks[choice.kind];
}

export function workspaceDisplayName(choice: WorkspaceChoice): string {
  const name = choice.detail.trim();
  return name.length > 0 ? name : "Name unavailable";
}

function ofKind(choices: WorkspaceChoice[], kind: WorkspaceChoice["kind"], membershipId: string): WorkspaceChoice | null {
  const matches = choices.filter((choice) => choice.kind === kind);
  return matches.find((choice) => choice.membershipId === membershipId) ?? matches[0] ?? null;
}

export function workspaceForPath(principal: Principal, pathname: string, membershipId = ""): WorkspaceChoice | null {
  const choices = workspaceChoices(principal);
  if (pathname.startsWith("/platform")) {
    return choices.find((choice) => choice.kind === "organization") ?? null;
  }
  if (pathname.startsWith("/agent")) {
    return ofKind(choices, "main-agent", membershipId);
  }
  if (pathname.startsWith("/branch")) {
    return ofKind(choices, "branch", membershipId);
  }
  if (pathname === "/desk/organization" || pathname.startsWith("/desk/organization/")) {
    return (
      ofKind(choices, "main-agent", membershipId) ??
      choices.find((choice) => choice.kind === "organization") ??
      choices.find((choice) => choice.kind === "funding") ??
      ofKind(choices, "branch", membershipId)
    );
  }
  if (pathname.startsWith("/desk/funding") || pathname.startsWith("/desk/reconciliation") || pathname.startsWith("/desk/controls")) {
    return choices.find((choice) => choice.kind === "funding") ?? ofKind(choices, "main-agent", membershipId);
  }
  if (pathname.startsWith("/desk")) {
    return ofKind(choices, "operator", membershipId) ?? ofKind(choices, "review", membershipId);
  }
  return null;
}

export function taskIsCurrent(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
