import type { ReactNode } from "react";
import type { Metadata } from "next";
import { SessionMark } from "./lib/session-mark";
import "./globals.css";

export const metadata: Metadata = {
  title: "Remittance platform",
  description: "Operator desk for customer service, transfers, payouts, and private documents.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <SessionMark />
        {children}
      </body>
    </html>
  );
}
