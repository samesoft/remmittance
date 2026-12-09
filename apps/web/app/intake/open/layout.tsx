import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CustomerCaptureLayout } from "../../ui/customer-capture-layout";

export const metadata: Metadata = {
  title: "Scan document",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function IntakeLayout({ children }: { children: ReactNode }) {
  return <CustomerCaptureLayout>{children}</CustomerCaptureLayout>;
}
