import type { ReactNode } from "react";
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Remittance platform",
  description: "Operator desk for customer service, transfers, payouts, and private documents.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(!sessionStorage.getItem('remit.accessToken'))document.documentElement.setAttribute('data-remit-session','signed-out')}catch(e){}",
          }}
        />
        {children}
      </body>
    </html>
  );
}
