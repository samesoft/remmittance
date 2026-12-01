"use client";

const membershipKey = "remit.membershipId";

export function readMembershipId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.sessionStorage.getItem(membershipKey) ?? "";
}

export function saveMembershipId(membershipId: string): void {
  if (membershipId) {
    window.sessionStorage.setItem(membershipKey, membershipId);
    return;
  }
  window.sessionStorage.removeItem(membershipKey);
}
