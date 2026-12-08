import type { Principal } from "./api";

export type WorkspaceChoice = {
  id: string;
  kind: "organization" | "main-agent" | "branch" | "operator" | "review" | "funding" | "compliance";
  label: string;
  summary: string;
  detail: string;
  href: string;
  membershipId: string | null;
};

function placeName(businessName: string, branchName: string): string {
  const business = businessName.trim();
  const branch = branchName.trim();
  if (business && branch && business !== branch) {
    return `${business} · ${branch}`;
  }
  return business || branch || "Name unavailable";
}

const destinations = new Set([
  "/platform/company",
  "/agent",
  "/branch",
  "/desk",
  "/desk/funding",
  "/platform/customers",
]);

export function workspaceChoices(principal: Principal): WorkspaceChoice[] {
  const choices: WorkspaceChoice[] = [];
  if (principal.platformRoles.includes("PLATFORM_ADMIN")) {
    choices.push({
      id: "platform-admin",
      kind: "organization",
      label: "Organization setup",
      summary: "Company profile, agents, and platform settings.",
      detail: principal.platformCompanyName?.trim() || "Name unavailable",
      href: "/platform/company",
      membershipId: null,
    });
  }
  for (const membership of principal.memberships) {
    if (membership.role === "MAIN_ADMIN" || membership.role === "MAIN_AGENT_ADMIN") {
      choices.push({
        id: membership.id,
        kind: "main-agent",
        label: "Main-agent administration",
        summary: "Branches, legal profile, and agent setup.",
        detail: placeName(membership.businessName, membership.branchName),
        href: "/agent",
        membershipId: membership.id,
      });
    } else if (membership.role === "BRANCH_ADMIN" || membership.role === "SUB_AGENT_ADMIN") {
      choices.push({
        id: membership.id,
        kind: "branch",
        label: "Branch administration",
        summary: "People who work at this branch.",
        detail: placeName(membership.businessName, membership.branchName),
        href: "/branch",
        membershipId: membership.id,
      });
    } else if (membership.role === "OPERATOR") {
      choices.push({
        id: membership.id,
        kind: "operator",
        label: "Operator desk",
        summary: "Customers, transfers, and payouts.",
        detail: placeName(membership.businessName, membership.branchName),
        href: "/desk",
        membershipId: membership.id,
      });
    } else if (membership.role === "DOCUMENT_REVIEWER") {
      choices.push({
        id: membership.id,
        kind: "review",
        label: "Document review",
        summary: "Review documents from the operator desk.",
        detail: placeName(membership.businessName, membership.branchName),
        href: "/desk",
        membershipId: membership.id,
      });
    }
  }
  if (principal.platformRoles.includes("PLATFORM_FINANCE")) {
    choices.push({
      id: "platform-finance",
      kind: "funding",
      label: "Funding",
      summary: "Prepaid deposits, reconciliation, and approvals.",
      detail: principal.platformCompanyName?.trim() || "Name unavailable",
      href: "/desk/funding",
      membershipId: null,
    });
  }
  if (principal.platformRoles.includes("PLATFORM_COMPLIANCE")) {
    choices.push({
      id: "platform-compliance",
      kind: "compliance",
      label: "Compliance",
      summary: "Review customer documents for every company.",
      detail: principal.platformCompanyName?.trim() || "Name unavailable",
      href: "/platform/customers",
      membershipId: null,
    });
  }
  return choices.filter((choice) => destinations.has(choice.href));
}

export function canOpenOrganization(principal: Principal | null): boolean {
  if (!principal) {
    return false;
  }
  return (
    principal.platformRoles.includes("PLATFORM_ADMIN") ||
    principal.platformRoles.includes("PLATFORM_FINANCE") ||
    principal.memberships.some(
      (membership) =>
        membership.role === "MAIN_ADMIN" ||
        membership.role === "MAIN_AGENT_ADMIN" ||
        membership.role === "BRANCH_ADMIN" ||
        membership.role === "SUB_AGENT_ADMIN",
    )
  );
}

export type PasswordSignIn =
  | { ok: true; accessToken: string }
  | { ok: false; reason: "invalid_credentials" | "unavailable" };

export const platformUsernameDomain = "staff.remit.local";

const usernamePattern = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export function signInIdentity(entry: string): string {
  const value = entry.trim().toLowerCase();
  if (value.includes("@")) {
    return value;
  }
  return `${value}@${platformUsernameDomain}`;
}

export function accountUpdateError(username: string, currentPassword: string, nextPassword: string, confirm: string): string {
  const name = username.trim().toLowerCase();
  if (!usernamePattern.test(name)) {
    return name.length === 0 ? "Enter a username." : "Use 2 to 32 characters: letters, numbers, and . _ -.";
  }
  if (currentPassword.length === 0) {
    return "Enter the current password.";
  }
  if (currentPassword.length > 72 || nextPassword.length > 72) {
    return "The password cannot be longer than 72 characters.";
  }
  if (nextPassword.length === 0 && confirm.length === 0) {
    return "";
  }
  if (nextPassword.length === 0 || nextPassword !== confirm) {
    return "Enter the same password in both fields.";
  }
  return "";
}

export function newAccountError(username: string, password: string, confirm: string): string {
  const name = username.trim().toLowerCase();
  if (!usernamePattern.test(name)) {
    return name.length === 0 ? "Enter a username." : "Use 2 to 32 characters: letters, numbers, and . _ -.";
  }
  if (password.length === 0) {
    return "Enter a password.";
  }
  if (password.length > 72) {
    return "The password cannot be longer than 72 characters.";
  }
  if (password !== confirm) {
    return "Enter the same password in both fields.";
  }
  return "";
}

export async function signInWithPassword(email: string, password: string): Promise<PasswordSignIn> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!supabaseUrl || !anonKey) {
    return { ok: false, reason: "unavailable" };
  }
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anonKey, "content-type": "application/json" },
      body: JSON.stringify({ email: signInIdentity(email), password }),
    });
    let accessToken = "";
    try {
      const payload = (await response.json()) as { access_token?: string };
      accessToken = payload.access_token ?? "";
    } catch {
      accessToken = "";
    }
    if (response.ok && accessToken.length > 0) {
      return { ok: true, accessToken };
    }
    if (response.status === 400 || response.status === 401) {
      return { ok: false, reason: "invalid_credentials" };
    }
    return { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
