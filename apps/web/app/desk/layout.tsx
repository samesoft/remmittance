import type { ReactNode } from "react";
import { rememberedPrincipal } from "../lib/remembered-principal";
import { SessionProvider } from "../lib/session";
import { mainAgentPreviewPrincipal } from "../ui/preview-principals";
import { DeskFrame } from "./desk-frame";

export default async function DeskLayout({ children }: { children: ReactNode }) {
  const initialPrincipal = await rememberedPrincipal();
  return (
    <SessionProvider previewPrincipal={mainAgentPreviewPrincipal} initialPrincipal={initialPrincipal}>
      <DeskFrame>{children}</DeskFrame>
    </SessionProvider>
  );
}
