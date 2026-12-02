import type { ReactNode } from "react";
import { rememberedPrincipal } from "../lib/remembered-principal";
import { SessionProvider } from "../lib/session";
import { mainAgentPreviewPrincipal } from "../ui/preview-principals";
import { WorkspaceLayout } from "../ui/workspace-layout";

export default async function AgentLayout({ children }: { children: ReactNode }) {
  const initialPrincipal = await rememberedPrincipal();
  return (
    <SessionProvider previewPrincipal={mainAgentPreviewPrincipal} initialPrincipal={initialPrincipal}>
      <WorkspaceLayout>{children}</WorkspaceLayout>
    </SessionProvider>
  );
}
