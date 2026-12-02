import type { ReactNode } from "react";

export function ListPage({
  header,
  filters,
  children,
  className,
}: {
  header: ReactNode;
  filters?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `ui-pattern ui-list ${className}` : "ui-pattern ui-list"}>
      {header}
      {filters}
      {children}
    </section>
  );
}

export function FormPage({
  header,
  children,
  className,
}: {
  header: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `ui-pattern ui-form-page ${className}` : "ui-pattern ui-form-page"}>
      {header}
      {children}
    </section>
  );
}

export function DetailPage({
  header,
  facts,
  children,
  className,
}: {
  header: ReactNode;
  facts?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={className ? `ui-pattern ui-detail ${className}` : "ui-pattern ui-detail"}>
      {header}
      {facts ? <div className="ui-facts">{facts}</div> : null}
      {children}
    </section>
  );
}

export function TransactionPage({
  header,
  entry,
  summary,
  children,
}: {
  header: ReactNode;
  entry: ReactNode;
  summary: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="ui-pattern ui-transaction">
      {header}
      <div className="ui-transaction-grid">
        <div className="ui-transaction-entry">{entry}</div>
        <aside className="ui-transaction-summary">{summary}</aside>
      </div>
      {children}
    </section>
  );
}
