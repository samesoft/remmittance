import type { ReactNode } from "react";
import { Button } from "./components";

export function LoadingState({ label }: { label: string }) {
  return (
    <p className="ui-loading" role="status" aria-live="polite">
      {label}
    </p>
  );
}

export function ErrorState({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
}) {
  return (
    <main className="ui-state">
      <h1>{title}</h1>
      {detail ? <p>{detail}</p> : null}
      {onRetry ? (
        <Button variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </main>
  );
}

export function AccessDenied({
  title = "Access denied",
  detail,
  onSignOut,
}: {
  title?: string;
  detail?: string;
  onSignOut?: () => void;
}) {
  return (
    <main className="ui-state">
      <h1>{title}</h1>
      {detail ? <p>{detail}</p> : null}
      {onSignOut ? (
        <Button variant="secondary" onClick={onSignOut}>
          Sign out
        </Button>
      ) : null}
    </main>
  );
}

export function StateNote({ children }: { children: ReactNode }) {
  return <p className="ui-hint">{children}</p>;
}
