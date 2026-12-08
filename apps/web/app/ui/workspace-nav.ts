import type { Principal } from "../lib/api";
import { workspaceChoices, type WorkspaceChoice } from "../lib/staff-session";

export type NavTask = {
  href: string;
  label: string;
};

const tasks: Record<WorkspaceChoice["kind"], NavTask[]> = {
  organization: [
    { href: "/platform/company", label: "Company" },
    { href: "/platform/users", label: "Users" },
    { href: "/platform/role-menus", label: "Role menus" },
    { href: "/platform/journal", label: "Journal" },
    { href: "/platform/database", label: "Database" },
    { href: "/platform/main-agents", label: "Main agents" },
    { href: "/platform/customers", label: "Customer report" },
    { href: "/platform/settings/customer-forms", label: "Customer forms" },
    { href: "/platform/settings/agent-requirements", label: "Agent requirements" },
    { href: "/platform/settings/local-issuer", label: "Local issuer & printing" },
    { href: "/platform/settings/sending-rules", label: "Regional sending rules" },
    { href: "/platform/settings/countries", label: "Countries" },
    { href: "/platform/settings/cities", label: "Cities" },
    { href: "/platform/settings/transfer-purposes", label: "Transfer purposes" },
    { href: "/platform/settings/fees", label: "Fees & commissions" },
  ],
  "main-agent": [
    { href: "/agent", label: "Overview" },
    { href: "/agent/sub-agents", label: "Sub-agents" },
    { href: "/agent/users", label: "Users" },
    { href: "/agent/legal-profile", label: "Legal profile & documents" },
    { href: "/agent/exchange", label: "Exchange rate" },
    { href: "/desk/funding", label: "Funding" },
    { href: "/desk/reconciliation", label: "Reconciliation" },
    { href: "/desk/organization", label: "Organization" },
  ],
  branch: [
    { href: "/branch", label: "Overview" },
    { href: "/branch/users", label: "Users" },
    { href: "/branch/legal-profile", label: "Legal profile & documents" },
  ],
  operator: [
    { href: "/desk", label: "Desk" },
    { href: "/desk/transfers/new", label: "New transfer" },
    { href: "/desk/transfers/report", label: "Today's transfers" },
    { href: "/desk/transfers/unpaid", label: "Unpaid" },
    { href: "/desk/intake", label: "Customer intake" },
    { href: "/desk/payout", label: "Payout" },
    { href: "/desk/customers", label: "Serve a customer" },
  ],
  review: [
    { href: "/desk", label: "Desk" },
    { href: "/desk/intake", label: "Customer intake" },
    { href: "/desk/compliance", label: "Compliance" },
    { href: "/desk/compliance/report", label: "Case report" },
  ],
  compliance: [
    { href: "/platform/customers", label: "Customer report" },
    { href: "/desk/compliance", label: "Compliance" },
    { href: "/desk/compliance/documents", label: "Document lookup" },
    { href: "/desk/compliance/report", label: "Case report" },
  ],
  funding: [
    { href: "/desk/funding", label: "Funding" },
    { href: "/platform/journal", label: "Journal" },
    { href: "/platform/settings/fees", label: "Fees & commissions" },
    { href: "/desk/reconciliation", label: "Reconciliation" },
    { href: "/desk/controls", label: "Financial controls" },
  ],
};

export const menuCatalog: NavTask[] = [
  { href: "/platform/company", label: "Company" },
  { href: "/platform/users", label: "Platform users" },
  { href: "/platform/role-menus", label: "Role menus" },
  { href: "/platform/journal", label: "Journal" },
  { href: "/platform/database", label: "Database" },
  { href: "/platform/main-agents", label: "Main agents" },
  { href: "/platform/customers", label: "Customer report" },
  { href: "/platform/settings/customer-forms", label: "Customer forms" },
  { href: "/platform/settings/agent-requirements", label: "Agent requirements" },
  { href: "/platform/settings/local-issuer", label: "Local issuer & printing" },
  { href: "/platform/settings/sending-rules", label: "Regional sending rules" },
  { href: "/platform/settings/countries", label: "Countries" },
  { href: "/platform/settings/cities", label: "Cities" },
  { href: "/platform/settings/transfer-purposes", label: "Transfer purposes" },
  { href: "/platform/settings/fees", label: "Fees & commissions" },
  { href: "/platform/settings/payout-otp", label: "Payout code" },
  { href: "/agent", label: "Main-agent overview" },
  { href: "/agent/sub-agents", label: "Sub-agents" },
  { href: "/agent/users", label: "Main-agent users" },
  { href: "/agent/legal-profile", label: "Main-agent legal profile" },
  { href: "/agent/exchange", label: "Exchange rate" },
  { href: "/branch", label: "Branch overview" },
  { href: "/branch/users", label: "Branch users" },
  { href: "/branch/legal-profile", label: "Branch legal profile" },
  { href: "/desk", label: "Desk" },
  { href: "/desk/transfers/new", label: "New transfer" },
  { href: "/desk/transfers/report", label: "Today's transfers" },
  { href: "/desk/transfers/unpaid", label: "Unpaid" },
  { href: "/desk/intake", label: "Customer intake" },
  { href: "/desk/payout", label: "Payout" },
  { href: "/desk/customers", label: "Serve a customer" },
  { href: "/desk/compliance", label: "Compliance" },
  { href: "/desk/compliance/report", label: "Case report" },
  { href: "/desk/funding", label: "Funding" },
  { href: "/desk/reconciliation", label: "Reconciliation" },
  { href: "/desk/controls", label: "Financial controls" },
  { href: "/desk/organization", label: "Organization" },
];

export function menuRoleForWorkspace(choice: WorkspaceChoice, principal: Principal): string {
  if (choice.kind === "organization") {
    return "PLATFORM_ADMIN";
  }
  if (choice.kind === "funding") {
    return "PLATFORM_FINANCE";
  }
  if (choice.kind === "compliance") {
    return "PLATFORM_COMPLIANCE";
  }
  const membership = principal.memberships.find((item) => item.id === choice.membershipId) ?? principal.memberships[0];
  if (membership?.role === "MAIN_ADMIN" || membership?.role === "MAIN_AGENT_ADMIN") {
    return "MAIN_AGENT_ADMIN";
  }
  if (membership?.role === "BRANCH_ADMIN" || membership?.role === "SUB_AGENT_ADMIN") {
    return "SUB_AGENT_ADMIN";
  }
  if (membership?.role === "DOCUMENT_REVIEWER") {
    return "DOCUMENT_REVIEWER";
  }
  return "OPERATOR";
}

export function assignedTasks(choice: WorkspaceChoice, hrefs: readonly string[]): NavTask[] {
  const allowed = new Set(hrefs);
  const visible = tasks[choice.kind].filter((task) => allowed.has(task.href));
  if (choice.kind === "organization" && !visible.some((task) => task.href === "/platform/role-menus")) {
    visible.splice(2, 0, { href: "/platform/role-menus", label: "Role menus" });
  }
  if (
    choice.kind === "compliance" &&
    allowed.has("/desk/compliance") &&
    !visible.some((task) => task.href === "/desk/compliance/documents")
  ) {
    const compliance = visible.findIndex((task) => task.href === "/desk/compliance");
    const lookup = { href: "/desk/compliance/documents", label: "Document lookup" };
    if (compliance >= 0) {
      visible.splice(compliance + 1, 0, lookup);
    } else {
      visible.push(lookup);
    }
  }
  if (choice.kind === "operator" && !visible.some((task) => task.href === "/desk/payout")) {
    const payout = { href: "/desk/payout", label: "Payout" };
    const customers = visible.findIndex((task) => task.href === "/desk/customers");
    if (customers >= 0) {
      visible.splice(customers, 0, payout);
    } else {
      visible.push(payout);
    }
  }
  return visible;
}

export function menuAllows(pathname: string, hrefs: readonly string[]): boolean {
  const matches = menuCatalog.filter((task) => pathname === task.href || pathname.startsWith(`${task.href}/`));
  if (matches.length === 0) {
    return true;
  }
  const longest = matches.reduce((best, task) => (task.href.length > best.href.length ? task : best));
  if (longest.href === "/platform/role-menus" || longest.href === "/desk/payout") {
    return true;
  }
  return hrefs.includes(longest.href);
}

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

export function workspaceForPath(
  principal: Principal,
  pathname: string,
  membershipId = "",
  workspaceId = "",
): WorkspaceChoice | null {
  const choices = workspaceChoices(principal);
  if (pathname === "/platform/journal" || pathname.startsWith("/platform/journal/")) {
    return (
      choices.find((choice) => choice.kind === "organization") ??
      choices.find((choice) => choice.kind === "funding") ??
      null
    );
  }
  if (pathname.startsWith("/platform/settings/fees")) {
    return (
      choices.find((choice) => choice.kind === "organization") ??
      choices.find((choice) => choice.kind === "funding") ??
      null
    );
  }
  if (pathname === "/platform/customers" || pathname.startsWith("/platform/customers/")) {
    return (
      choices.find((choice) => choice.kind === "compliance") ??
      choices.find((choice) => choice.kind === "organization") ??
      null
    );
  }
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
  if (pathname === "/desk/controls" || pathname.startsWith("/desk/controls/")) {
    const selected = workspaceId ? choices.find((choice) => choice.id === workspaceId) : undefined;
    if (selected) {
      return selected;
    }
    const selectedMembership = choices.find((choice) => choice.membershipId === membershipId && membershipId !== "");
    return (
      selectedMembership ??
      ofKind(choices, "main-agent", membershipId) ??
      ofKind(choices, "branch", membershipId) ??
      ofKind(choices, "operator", membershipId) ??
      ofKind(choices, "review", membershipId) ??
      choices.find((choice) => choice.kind === "funding") ??
      null
    );
  }
  if (pathname.startsWith("/desk/funding") || pathname.startsWith("/desk/reconciliation")) {
    return choices.find((choice) => choice.kind === "funding") ?? ofKind(choices, "main-agent", membershipId);
  }
  if (pathname === "/desk/compliance" || pathname.startsWith("/desk/compliance/")) {
    const selected = workspaceId ? choices.find((choice) => choice.id === workspaceId) : undefined;
    if (selected && (selected.kind === "review" || selected.kind === "compliance")) {
      return selected;
    }
    return ofKind(choices, "review", membershipId) ?? choices.find((choice) => choice.kind === "compliance") ?? null;
  }
  if (pathname.startsWith("/desk")) {
    return ofKind(choices, "operator", membershipId) ?? ofKind(choices, "review", membershipId);
  }
  return null;
}

export function taskIsCurrent(pathname: string, href: string, hrefs: readonly string[] = [href]): boolean {
  const matches = (candidate: string) => pathname === candidate || pathname.startsWith(`${candidate}/`);
  if (!matches(href)) {
    return false;
  }
  return !hrefs.some((other) => other.length > href.length && matches(other));
}
