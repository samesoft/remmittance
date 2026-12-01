import type { ReactNode } from "react";
import { SessionProvider } from "../lib/session";
import { platformPreviewPrincipal } from "../ui/preview-principals";
import { WorkspaceLayout } from "../ui/workspace-layout";

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider previewPrincipal={platformPreviewPrincipal}>
      <WorkspaceLayout>{children}</WorkspaceLayout>
    </SessionProvider>
  );
}
