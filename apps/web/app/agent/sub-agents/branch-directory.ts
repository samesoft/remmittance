export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

export type BranchRecord = {
  name: string;
  code: string;
  status: string;
};

export function branchStatusLabel(status: string): { text: string; tone: BadgeTone } {
  if (status === "ACTIVE") {
    return { text: "Active", tone: "success" };
  }
  if (status === "SUSPENDED") {
    return { text: "Suspended", tone: "danger" };
  }
  if (status === "DRAFT") {
    return { text: "Draft", tone: "neutral" };
  }
  if (status.trim().length === 0) {
    return { text: "Unknown", tone: "neutral" };
  }
  return { text: status, tone: "neutral" };
}

export function invitationLabel(status: string | null | undefined): { text: string; tone: BadgeTone } {
  const value = (status ?? "").trim();
  if (value === "none") {
    return { text: "Not sent", tone: "neutral" };
  }
  if (value.length === 0) {
    return { text: "Unknown", tone: "neutral" };
  }
  const parts = value.split("·").map((part) => part.trim().toUpperCase());
  const inviteStatus = parts[0] ?? "";
  const delivery = parts[1] ?? "";
  if (delivery === "FAILED") {
    return { text: "Failed", tone: "danger" };
  }
  if (inviteStatus === "ACCEPTED") {
    return { text: "Accepted", tone: "success" };
  }
  if (inviteStatus === "REVOKED") {
    return { text: "Revoked", tone: "danger" };
  }
  if (inviteStatus === "EXPIRED") {
    return { text: "Expired", tone: "warning" };
  }
  if (inviteStatus === "PENDING" && delivery === "SENT") {
    return { text: "Sent", tone: "info" };
  }
  if (inviteStatus === "PENDING") {
    return { text: "Pending", tone: "warning" };
  }
  return { text: "Unknown", tone: "neutral" };
}

export function signInLabel(state: string | null | undefined): { text: string; tone: BadgeTone } {
  if (state === "temporary") {
    return { text: "Temporary password", tone: "warning" };
  }
  if (state === "ready") {
    return { text: "Ready", tone: "success" };
  }
  return { text: "No sign-in", tone: "neutral" };
}

export function filterBranches<T extends BranchRecord>(branches: readonly T[], query: string, status: string): T[] {
  const needle = query.trim().toLowerCase();
  return branches.filter((branch) => {
    const matchesQuery =
      needle.length === 0 || branch.name.toLowerCase().includes(needle) || branch.code.toLowerCase().includes(needle);
    const matchesStatus = status.length === 0 || branch.status === status;
    return matchesQuery && matchesStatus;
  });
}
