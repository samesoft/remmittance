"use client";

import Link from "next/link";
import { cloneElement, isValidElement, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactElement, type ReactNode, type Ref, type SelectHTMLAttributes } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet";
  pending?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "primary", className, type = "button", ref, pending = false, disabled, ...props }: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      {...props}
      className={join("ui-button", `ui-button-${variant}`, pending ? "is-pending" : undefined, className)}
      disabled={Boolean(disabled) || pending}
      aria-busy={pending || undefined}
    />
  );
}

export function ButtonLink({
  href,
  children,
  variant = "primary",
  onClick,
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "quiet";
  onClick?: () => void;
}) {
  return (
    <Link className={join("ui-button", `ui-button-${variant}`)} href={href} onClick={onClick}>
      {children}
    </Link>
  );
}

export function PageHeader({
  breadcrumb,
  title,
  description,
  action,
}: {
  breadcrumb?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="ui-page-header">
      {breadcrumb ? (
        <nav className="ui-breadcrumb" aria-label="Breadcrumb">
          {breadcrumb}
        </nav>
      ) : null}
      <div className="ui-page-heading">
        <div>
          <h1>{title}</h1>
          {description ? <p>{description}</p> : null}
        </div>
        {action ? <div className="ui-page-action">{action}</div> : null}
      </div>
    </header>
  );
}

export function FieldCaption({ children, mode }: { children: ReactNode; mode: "required" | "optional" }) {
  return (
    <span>
      {children}
      {mode === "required" ? (
        <span className="ui-required" aria-hidden="true">
          {" *"}
        </span>
      ) : (
        <span className="ui-optional"> (optional)</span>
      )}
    </span>
  );
}

export function FormField({
  id,
  label,
  children,
  hint,
  required = false,
  optional = false,
  error,
}: {
  id: string;
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter((item) => item && item.length > 0).join(" ") || undefined;
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label}
        {required ? (
          <span className="ui-required" aria-hidden="true">
            *
          </span>
        ) : null}
        {optional ? <span className="ui-optional"> (optional)</span> : null}
      </label>
      {markControl(children, { id, required, invalid: Boolean(error), describedBy })}
      {hint ? (
        <p id={hintId} className="ui-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="ui-field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props}>{children}</select>;
}

type CheckProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  id: string;
  label: string;
};

export function CheckboxField({ id, label, ...props }: CheckProps) {
  return (
    <label className="ui-check" htmlFor={id}>
      <input id={id} type="checkbox" {...props} />
      <span>{label}</span>
    </label>
  );
}

export function StatusBadge({
  tone,
  children,
}: {
  tone: "neutral" | "success" | "warning" | "danger" | "info";
  children: string;
}) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>;
}

export function InlineAlert({ tone, children }: { tone: "danger" | "info" | "success"; children: ReactNode }) {
  return (
    <div className={`ui-alert ui-alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function FilterBar({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="ui-filter">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function DataTable({
  caption,
  columns,
  rows,
  className,
}: {
  caption: string;
  columns: Array<{ key: string; header: ReactNode; label?: string; align?: "start" | "end"; priority?: "primary" | "secondary" }>;
  rows: Array<{ id: string; cells: Record<string, ReactNode>; onSelect?: () => void; selected?: boolean; className?: string }>;
  className?: string;
}) {
  return (
    <div className={join("ui-table-wrap", className)}>
      <table className="ui-table">
        <caption className="ui-caption">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={columnClass(column)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className={join(row.className, row.selected ? "is-selected" : undefined, row.onSelect ? "is-clickable" : undefined) || undefined}
              onClick={row.onSelect}
              onKeyDown={row.onSelect ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  row.onSelect?.();
                }
              } : undefined}
              tabIndex={row.onSelect ? 0 : undefined}
            >
              {columns.map((column) => (
                <td key={column.key} className={columnClass(column)} data-label={column.label}>
                  {row.cells[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="ui-empty">
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

export function FormTabs({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: Array<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const current = tabs.findIndex((item) => item.id === value);
    const next =
      event.key === "ArrowRight" ? tabs[(current + 1) % tabs.length]
      : event.key === "ArrowLeft" ? tabs[(current - 1 + tabs.length) % tabs.length]
      : event.key === "Home" ? tabs[0]
      : event.key === "End" ? tabs[tabs.length - 1]
      : null;
    if (!next) {
      return;
    }
    event.preventDefault();
    onChange(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  }

  return (
    <div className="ui-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((item) => (
        <button
          key={item.id}
          id={`tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          aria-controls={`panel-${item.id}`}
          tabIndex={value === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function markControl(
  children: ReactNode,
  state: { id: string; required: boolean; invalid: boolean; describedBy?: string },
): ReactNode {
  if (!isValidElement(children) || typeof children.type !== "string" || !["input", "select", "textarea"].includes(children.type)) {
    return children;
  }
  const control = children as ReactElement<{ id?: string; required?: boolean; "aria-required"?: boolean; "aria-invalid"?: boolean; "aria-describedby"?: string }>;
  const described = [control.props["aria-describedby"], state.describedBy].filter((item) => item && item.length > 0).join(" ") || undefined;
  return cloneElement(control, {
    id: control.props.id ?? state.id,
    required: state.required || undefined,
    "aria-required": state.required || undefined,
    "aria-invalid": state.invalid || undefined,
    "aria-describedby": described,
  });
}

function columnClass(column: { align?: "start" | "end"; priority?: "primary" | "secondary" }): string | undefined {
  return join(column.align === "end" ? "is-end" : undefined, column.priority === "secondary" ? "is-secondary" : undefined) || undefined;
}

function join(...parts: Array<string | undefined>): string {
  return parts.filter((part) => part && part.length > 0).join(" ");
}
