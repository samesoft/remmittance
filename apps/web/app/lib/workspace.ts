"use client";

const membershipKey = "remit.membershipId";
const workspaceKey = "remit.workspaceId";

export function readMembershipId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.sessionStorage.getItem(membershipKey) ?? "";
}

export function saveMembershipId(membershipId: string): void {
  if (typeof window === "undefined") {
    return;
  }
  if (membershipId) {
    window.sessionStorage.setItem(membershipKey, membershipId);
  } else {
    window.sessionStorage.removeItem(membershipKey);
  }
  for (const listener of membershipListeners) {
    listener();
  }
}

const membershipListeners = new Set<() => void>();
const workspaceListeners = new Set<() => void>();

export function subscribeMembership(listener: () => void): () => void {
  membershipListeners.add(listener);
  return () => {
    membershipListeners.delete(listener);
  };
}

export function readWorkspaceId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.sessionStorage.getItem(workspaceKey) ?? "";
}

export function saveWorkspaceId(workspaceId: string): void {
  if (typeof window === "undefined") {
    return;
  }
  if (workspaceId) {
    window.sessionStorage.setItem(workspaceKey, workspaceId);
  } else {
    window.sessionStorage.removeItem(workspaceKey);
  }
  for (const listener of workspaceListeners) {
    listener();
  }
}

export function subscribeWorkspace(listener: () => void): () => void {
  workspaceListeners.add(listener);
  return () => {
    workspaceListeners.delete(listener);
  };
}
