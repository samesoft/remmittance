import type { ReactNode } from "react";
import { SessionProvider } from "../lib/session";
import { mainAgentPreviewPrincipal } from "../ui/preview-principals";
import { DeskFrame } from "./desk-frame";

export default function DeskLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider previewPrincipal={mainAgentPreviewPrincipal}>
      <DeskFrame>{children}</DeskFrame>
    </SessionProvider>
  );
}
