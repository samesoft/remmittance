"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { WorkspaceLayout } from "../ui/workspace-layout";
import { PlatformShell } from "./platform-shell";

const pilotPaths = new Set(["/platform/main-agents", "/platform/main-agents/new"]);

export function PlatformFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pilotPaths.has(pathname)) {
    return <WorkspaceLayout>{children}</WorkspaceLayout>;
  }
  return <PlatformShell>{children}</PlatformShell>;
}
