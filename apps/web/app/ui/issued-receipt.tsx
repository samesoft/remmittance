"use client";

import type { ReactNode } from "react";
import { Button } from "./components";

export function IssuedReceiptSlip({
  title = "Sender receipt",
  lines,
  notice,
  error,
  extra,
  onPrint,
  onPdf,
  onDismiss,
}: {
  title?: string;
  lines: string[];
  notice?: string;
  error?: string;
  extra?: ReactNode;
  onPrint?: () => void;
  onPdf?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <section className="print-sheet receipt-slip">
      <h2>{title}</h2>
      {notice ? <p className="send-note print-hide">{notice}</p> : null}
      {error ? <p className="error print-hide">{error}</p> : null}
      {lines.length > 0 ? <pre className="receipt-lines">{lines.join("\n")}</pre> : null}
      {extra}
      <div className="receipt-slip-actions print-hide">
        {lines.length > 0 && onPrint ? <Button onClick={onPrint}>Print receipt</Button> : null}
        {onPdf ? (
          <Button variant="secondary" onClick={onPdf}>
            PDF
          </Button>
        ) : null}
        {onDismiss ? (
          <Button variant="quiet" onClick={onDismiss}>
            Done
          </Button>
        ) : null}
      </div>
    </section>
  );
}
