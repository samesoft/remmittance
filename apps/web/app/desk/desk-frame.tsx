"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { WorkspaceLayout } from "../ui/workspace-layout";
import { DeskShell } from "./desk-shell";

export function DeskFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (
    pathname === "/desk/organization" ||
    pathname === "/desk" ||
    pathname === "/desk/transfers/new" ||
    pathname === "/desk/transfers/report" ||
    pathname === "/desk/transfers/unpaid" ||
    pathname === "/desk/payout" ||
    pathname === "/desk/controls" ||
    pathname === "/desk/funding" ||
    pathname.startsWith("/desk/funding/") ||
    pathname === "/desk/reconciliation" ||
    pathname.startsWith("/desk/reconciliation/") ||
    pathname === "/desk/compliance" ||
    pathname.startsWith("/desk/compliance/")
  ) {
    return <WorkspaceLayout>{children}</WorkspaceLayout>;
  }
  return <DeskShell>{children}</DeskShell>;
}
