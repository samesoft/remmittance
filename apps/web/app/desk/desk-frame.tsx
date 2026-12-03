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
    pathname === "/desk/controls"
  ) {
    return <WorkspaceLayout>{children}</WorkspaceLayout>;
  }
  return <DeskShell>{children}</DeskShell>;
}
