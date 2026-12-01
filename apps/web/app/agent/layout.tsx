import type { ReactNode } from "react";
import { SessionProvider } from "../lib/session";
import { mainAgentPreviewPrincipal } from "../ui/preview-principals";
import { WorkspaceLayout } from "../ui/workspace-layout";

export default function AgentLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider previewPrincipal={mainAgentPreviewPrincipal}>
      <WorkspaceLayout>{children}</WorkspaceLayout>
    </SessionProvider>
  );
}
