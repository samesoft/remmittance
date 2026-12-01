import type { ReactNode } from "react";

export function ListPage({
  header,
  filters,
  children,
}: {
  header: ReactNode;
  filters?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ui-pattern ui-list">
      {header}
      {filters}
      {children}
    </section>
  );
}

export function FormPage({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <section className="ui-pattern ui-form-page">
      {header}
      {children}
    </section>
  );
}

export function DetailPage({
  header,
  facts,
  children,
}: {
  header: ReactNode;
  facts?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="ui-pattern ui-detail">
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
