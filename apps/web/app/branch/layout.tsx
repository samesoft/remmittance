import type { ReactNode } from "react";
import { SessionProvider } from "../lib/session";
import { branchPreviewPrincipal } from "../ui/preview-principals";
import { WorkspaceLayout } from "../ui/workspace-layout";

export default function BranchLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider previewPrincipal={branchPreviewPrincipal}>
      <WorkspaceLayout>{children}</WorkspaceLayout>
    </SessionProvider>
  );
}
