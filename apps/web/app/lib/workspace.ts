"use client";

const membershipKey = "remit.membershipId";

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

export function subscribeMembership(listener: () => void): () => void {
  membershipListeners.add(listener);
  return () => {
    membershipListeners.delete(listener);
  };
}
