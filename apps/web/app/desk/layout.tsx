import type { ReactNode } from "react";
import { SessionProvider } from "../lib/session";
import { DeskShell } from "./desk-shell";

export default function DeskLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <DeskShell>{children}</DeskShell>
    </SessionProvider>
  );
}
