import type { ReactNode } from "react";

export function CustomerCaptureLayout({ children, brandName }: { children: ReactNode; brandName?: string }) {
  const brand = brandName?.trim() ?? "";
  return (
    <div className="capture-layout">
      <header className="capture-bar">
        <span className="capture-mark" aria-hidden="true">
          S
        </span>
        <strong>Same Soft</strong>
        {brand ? <span className="capture-brand">{brand}</span> : null}
      </header>
      {children}
    </div>
  );
}
