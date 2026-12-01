"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, readToken, type Principal } from "./lib/api";
import { workspaceChoices } from "./lib/staff-session";
import { saveMembershipId } from "./lib/workspace";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    const accessToken = readToken();
    if (!accessToken) {
      router.replace("/login");
      return;
    }
    void apiRequest<Principal>("/me", accessToken).then((result) => {
      if (!result.ok) {
        router.replace("/login");
        return;
      }
      const choices = workspaceChoices(result.data);
      const only = choices.length === 1 ? choices[0] : undefined;
      if (!only) {
        router.replace("/login");
        return;
      }
      if (only.membershipId) {
        saveMembershipId(only.membershipId);
      }
      router.replace(only.href);
    });
  }, [router]);

  return null;
}
