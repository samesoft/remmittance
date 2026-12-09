"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { tableKind, transactionResetConfirm } from "@remit/contracts";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { entryPreview } from "../../ui/preview-principals";
import { LoadingState } from "../../ui/states";
import { fillGroups, fillTableCount, groupTableCount, tableGroups, tableInFill, tableInGroup, type FillGroup, type TableGroup } from "./table-groups";

type DatabaseTable = {
  name: string;
  rowCount: number;
  lastEntry: string | null;
};

type DatabaseColumn = {
  name: string;
  dataType: string;
  primaryKey: boolean;
};

type TableRows = {
  name: string;
  rowCount: number;
  columns: DatabaseColumn[];
  rows: Array<Record<string, string | null>>;
  hiddenColumns: string[];
  limit: number;
};

type SortKey = "name" | "rows";

const schemaName = "app";

const previewTables: DatabaseTable[] = [
  { name: "journal_entries", rowCount: 2, lastEntry: "2026-12-01T08:15:00Z" },
  { name: "country_catalog", rowCount: 6, lastEntry: "2026-03-04T02:49:09Z" },
  { name: "city_catalog", rowCount: 49, lastEntry: "2026-11-23T04:33:57Z" },
  { name: "currencies", rowCount: 4, lastEntry: null },
];

const previewRows: TableRows = {
  name: "country_catalog",
  rowCount: 6,
  columns: [
    { name: "code", dataType: "char", primaryKey: true },
    { name: "name", dataType: "varchar", primaryKey: false },
    { name: "created_at", dataType: "timestamp", primaryKey: false },
  ],
  rows: [
    { code: "KE", name: "Kenya", created_at: "2025-06-20 00:00:00" },
    { code: "US", name: "United States", created_at: "2025-06-20 00:00:00" },
    { code: "SO", name: "Somalia", created_at: "2026-03-04 02:49:09" },
  ],
  hiddenColumns: [],
  limit: 20,
};

export default function DatabaseTablesPage() {
  const session = useSession();
  const [tables, setTables] = useState<DatabaseTable[]>(entryPreview ? previewTables : []);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<TableGroup>("transaction");
  const [fill, setFill] = useState<FillGroup>("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [ascending, setAscending] = useState(true);
  const [selected, setSelected] = useState(entryPreview ? "journal_entries" : "");
  const [rows, setRows] = useState<TableRows | null>(entryPreview ? previewRows : null);
  const [limit, setLimit] = useState("20");
  const [showKeys, setShowKeys] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(entryPreview);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [script, setScript] = useState<string | null>(null);
  const [scriptLoading, setScriptLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(false);
  const rowsRequest = useRef(0);
  const scriptRequest = useRef(0);

  async function loadTables(token: string): Promise<DatabaseTable[] | null> {
    const result = await apiRequest<{ tables: DatabaseTable[] }>("/platform/database/tables", token);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return null;
    }
    setTables(result.data.tables);
    setError("");
    return result.data.tables;
  }

  useEffect(() => {
    if (entryPreview || !session.token) {
      return;
    }
    let active = true;
    setLoaded(false);
    void loadTables(session.token).then((listed) => {
      if (!active) {
        return;
      }
      setLoaded(true);
      const first = listed?.find((table) => tableKind(table.name) === "transaction" && table.rowCount > 0)
        ?? listed?.find((table) => tableKind(table.name) === "transaction");
      if (first) {
        setSelected(first.name);
      }
    });
    return () => {
      active = false;
    };
  }, [session.token]);

  useEffect(() => {
    if (!selected || entryPreview) {
      return;
    }
    void loadRows(selected, limit);
  }, [selected, session.token]);

  useEffect(() => {
    if (!scriptOpen || !selected) {
      return;
    }
    void loadScript(selected);
  }, [selected, session.token]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = tables.filter((table) => table.name.includes(needle) && tableInGroup(table.name, group) && tableInFill(table.rowCount, fill));
    const sorted = [...filtered].sort((left, right) => {
      const difference = sortKey === "rows"
        ? left.rowCount - right.rowCount
        : left.name.localeCompare(right.name);
      return ascending ? difference : -difference;
    });
    return sorted;
  }, [tables, query, group, fill, sortKey, ascending]);

  async function loadRows(name: string, rawLimit: string): Promise<void> {
    if (entryPreview) {
      setRows(name === previewRows.name ? { ...previewRows, limit: Number(rawLimit) || 20 } : { ...previewRows, name, rowCount: 0, rows: [], limit: Number(rawLimit) || 20 });
      return;
    }
    const request = rowsRequest.current + 1;
    rowsRequest.current = request;
    setRowsLoading(true);
    setError("");
    const parsed = Number(rawLimit);
    const path = `/platform/database/tables/${encodeURIComponent(name)}?limit=${encodeURIComponent(String(Number.isInteger(parsed) ? parsed : 20))}`;
    const result = await apiRequest<TableRows>(path, session.token);
    if (rowsRequest.current !== request) {
      return;
    }
    setRowsLoading(false);
    if (!result.ok) {
      setRows(null);
      setError(failureText(result.error, result.message));
      return;
    }
    setRows(result.data);
    setError("");
  }

  async function loadScript(name: string): Promise<void> {
    const request = scriptRequest.current + 1;
    scriptRequest.current = request;
    setCopied(false);
    setScript(null);
    if (entryPreview) {
      setScriptLoading(false);
      setScript(sampleCreateScript(name));
      return;
    }
    if (!session.token) {
      return;
    }
    setScriptLoading(true);
    setError("");
    const result = await apiRequest<{ name: string; script: string }>(
      `/platform/database/tables/${encodeURIComponent(name)}/script`,
      session.token,
    );
    if (scriptRequest.current !== request) {
      return;
    }
    setScriptLoading(false);
    if (!result.ok) {
      setScriptOpen(false);
      setScript(null);
      setError(failureText(result.error, result.message));
      return;
    }
    setScript(result.data.script);
  }

  function toggleScript(): void {
    if (!selected) {
      return;
    }
    if (scriptOpen) {
      scriptRequest.current += 1;
      setScriptOpen(false);
      setScript(null);
      setScriptLoading(false);
      setCopied(false);
      return;
    }
    setScriptOpen(true);
    void loadScript(selected);
  }

  async function copyScript(): Promise<void> {
    if (!script) {
      return;
    }
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
    } catch {
      setCopied(false);
      setError("The create table script could not be copied.");
    }
  }

  async function refresh(): Promise<void> {
    setNotice("");
    if (entryPreview) {
      setLoaded(true);
      return;
    }
    setLoaded(false);
    const listed = await loadTables(session.token);
    setLoaded(true);
    if (selected) {
      await loadRows(selected, limit);
      return;
    }
    const first = listed?.find((table) => tableKind(table.name) === "transaction") ?? listed?.[0];
    if (first) {
      setSelected(first.name);
    }
  }

  async function clearTable(cascade: boolean): Promise<void> {
    if (!selected) {
      return;
    }
    const warning = cascade
      ? `Clear every row in ${schemaName}.${selected}, including tables that reference it? This does not post a reversal.`
      : `Clear every row in ${schemaName}.${selected}? Tables that still reference these rows are left unchanged.`;
    if (!window.confirm(warning)) {
      return;
    }
    setNotice("");
    setError("");
    if (entryPreview) {
      setTables((items) => items.map((table) => (table.name === selected ? { ...table, rowCount: 0, lastEntry: null } : table)));
      setRows((current) => current && current.name === selected ? { ...current, rowCount: 0, rows: [] } : current);
      setNotice(cascade ? "This preview does not clear related tables." : "This preview does not change the database.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ name: string }>(
      `/platform/database/tables/${encodeURIComponent(selected)}/truncate`,
      session.token,
      { method: "POST", body: JSON.stringify({ confirmName: selected, cascade }) },
    );
    setPending(false);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return;
    }
    setNotice(cascade ? `${schemaName}.${result.data.name} and the tables that reference it were cleared.` : `${schemaName}.${result.data.name} was cleared.`);
    await refresh();
  }

  async function resetTransactions(): Promise<void> {
    const warning = "Clear every transaction table, including the journal, transfers, holds, and intake sessions tied to transfers? Countries, cities, currencies, agents, users, customer profiles, fees, and forms stay. Prepaid becomes zero because it is the sum of journal lines. This does not post a reversal.";
    if (!window.confirm(warning)) {
      return;
    }
    setNotice("");
    setError("");
    if (entryPreview) {
      setTables((items) => items.map((table) => (
        tableKind(table.name) === "transaction" ? { ...table, rowCount: 0, lastEntry: null } : table
      )));
      setRows((current) => current && tableKind(current.name) === "transaction" ? { ...current, rowCount: 0, rows: [] } : current);
      setNotice("This preview does not change the database.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ tables: string[] }>(
      "/platform/database/transaction-tables/reset",
      session.token,
      { method: "POST", body: JSON.stringify({ confirm: transactionResetConfirm }) },
    );
    setPending(false);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return;
    }
    setNotice(`Transaction tables were cleared (${result.data.tables.length.toLocaleString("en-GB")}). Reference tables were left in place.`);
    await refresh();
  }

  const current = tables.find((table) => table.name === selected) ?? null;
  const preview = rows && rows.name === selected ? rows : null;

  return (
    <div className="db-browser">
      <aside className="db-browser-list" aria-label="Tables">
        <div className="db-browser-schema">
          <label>
            Schema
            <input value={schemaName} readOnly />
          </label>
          <button type="button" onClick={() => void refresh()}>Refresh</button>
        </div>
        <label className="db-browser-search">
          <span className="db-browser-sr">Search tables</span>
          <input
            type="search"
            value={query}
            placeholder="Search tables..."
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="db-browser-tabs" role="tablist" aria-label="Table groups">
          {tableGroups.map((item) => {
            const count = groupTableCount(tables, item.id);
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={group === item.id}
                aria-label={`${item.label}, ${count.toLocaleString("en-GB")} tables`}
                onClick={() => setGroup(item.id)}
              >
                <span>{item.label}</span>
                <strong className="db-browser-count">{count.toLocaleString("en-GB")}</strong>
              </button>
            );
          })}
        </div>
        <div className="db-browser-tabs db-browser-fill" role="tablist" aria-label="Tables by row count">
          {fillGroups.map((item) => {
            const count = fillTableCount(tables, group, item.id);
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={fill === item.id}
                aria-label={`${item.label}, ${count.toLocaleString("en-GB")} tables`}
                onClick={() => setFill(item.id)}
              >
                <span>{item.label}</span>
                <strong className="db-browser-count">{count.toLocaleString("en-GB")}</strong>
              </button>
            );
          })}
        </div>
        <p className="db-browser-hint">
          {group === "transaction"
            ? "Reset clears these tables so a test starts with an empty ledger. Reference tables stay."
            : "Countries, cities, and the rest of this list stay when transaction tables are reset."}
        </p>
        <button type="button" className="is-reset" disabled={pending} onClick={() => void resetTransactions()}>
          Reset transaction tables
        </button>
        <div className="db-browser-sort">
          <label>
            Sort by
            <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)}>
              <option value="name">Name</option>
              <option value="rows">Rows</option>
            </select>
          </label>
          <button type="button" onClick={() => setAscending((currentSort) => !currentSort)}>{ascending ? "Asc" : "Desc"}</button>
        </div>
        {!loaded ? <LoadingState label="Loading tables." /> : null}
        <ul>
          {visible.map((table) => (
            <li key={table.name}>
              <button
                type="button"
                className={table.name === selected ? "is-selected" : undefined}
                onClick={() => {
                  setSelected(table.name);
                  if (entryPreview) {
                    void loadRows(table.name, limit);
                  }
                }}
              >
                <strong>{table.name}</strong>
                <span>{tableSummary(table)}</span>
              </button>
            </li>
          ))}
        </ul>
        {loaded && visible.length === 0 ? (
          <p className="db-browser-empty">
            {query.trim() ? "No table name matches this search." : "No tables in this group."}
          </p>
        ) : null}
      </aside>
      <section className="db-browser-preview" aria-label="Table preview">
        <header>
          <h1>{current ? `Preview: ${schemaName}.${current.name}` : "Preview"}</h1>
        </header>
        {notice ? <p className="db-browser-notice" role="status">{notice}</p> : null}
        {error ? <p className="db-browser-error" role="alert">{error}</p> : null}
        <div className="db-browser-tools">
          <label>
            Limit
            <input
              type="number"
              min={1}
              max={200}
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
              onBlur={() => {
                if (selected) {
                  void loadRows(selected, limit);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && selected) {
                  event.preventDefault();
                  void loadRows(selected, limit);
                }
              }}
            />
          </label>
          <button type="button" onClick={() => void refresh()}>Reload Tables</button>
          <button
            type="button"
            className="is-script"
            aria-pressed={scriptOpen}
            disabled={!current}
            onClick={toggleScript}
          >
            {scriptOpen ? "Hide script" : "Create table script"}
          </button>
          <button type="button" className="is-clear" disabled={!current || pending} onClick={() => void clearTable(false)}>Clear Table</button>
          <button type="button" className="is-cascade" disabled={!current || pending} onClick={() => void clearTable(true)}>Clear + CASCADE</button>
          <label className="db-browser-key">
            <input type="checkbox" checked={showKeys} onChange={(event) => setShowKeys(event.target.checked)} />
            View Primary Key
          </label>
        </div>
        {scriptOpen && selected ? (
          <div className="db-browser-script-panel">
            <div className="db-browser-script-bar">
              <p>{`Current definition of ${schemaName}.${selected}. Opening this script does not change the database.`}</p>
              <button type="button" disabled={!script} onClick={() => void copyScript()}>{copied ? "Copied" : "Copy"}</button>
            </div>
            {scriptLoading ? <LoadingState label="Loading the create table script." /> : null}
            {script ? <pre className="db-browser-script">{script}</pre> : null}
          </div>
        ) : null}
        {rowsLoading ? <LoadingState label={current ? `Loading ${current.name}.` : "Loading rows."} /> : null}
        {preview && preview.hiddenColumns.length > 0 ? (
          <p className="db-browser-note">Passwords, tokens, file bytes, and storage locations are not shown.</p>
        ) : null}
        {preview && preview.rowCount > preview.rows.length ? (
          <p className="db-browser-note">{`Showing ${preview.rows.length.toLocaleString("en-GB")} of ${preview.rowCount.toLocaleString("en-GB")} rows.`}</p>
        ) : null}
        {preview && preview.columns.length > 0 ? (
          <div className="db-browser-grid-wrap">
            <table className="db-browser-grid">
              <thead>
                <tr>
                  {preview.columns.map((column) => (
                    <th key={column.name} className={showKeys && column.primaryKey ? "is-key" : undefined} scope="col">
                      <span>{column.name.replace(/_/g, " ")}</span>
                      <small>{column.dataType}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.length === 0 ? (
                  <tr>
                    <td colSpan={preview.columns.length}>This table has no rows.</td>
                  </tr>
                ) : preview.rows.map((row, index) => (
                  <tr key={`${preview.name}-${index}`}>
                    {preview.columns.map((column) => (
                      <td key={column.name} className={showKeys && column.primaryKey ? "is-key" : undefined}>{row[column.name] ?? ""}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {current && preview && preview.columns.length === 0 ? <p className="db-browser-note">Every column in this table is hidden.</p> : null}
        {!current && loaded ? <p className="db-browser-note">Select a table.</p> : null}
      </section>
    </div>
  );
}

function sampleCreateScript(name: string): string {
  return [
    `CREATE TABLE app.${name} (`,
    "    id uuid NOT NULL DEFAULT gen_random_uuid(),",
    `    CONSTRAINT ${name}_pkey PRIMARY KEY (id)`,
    ");",
  ].join("\n");
}

function tableSummary(table: DatabaseTable): string {
  const count = `Rows: ${table.rowCount.toLocaleString("en-GB")}`;
  const when = formatEntry(table.lastEntry);
  return when ? `${count} · Last entry: ${when}` : count;
}

function formatEntry(value: string | null): string {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getUTCDate())}-${pad(date.getUTCMonth() + 1)}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function failureText(error: string, message?: string): string {
  if (message) {
    return message;
  }
  if (error === "forbidden") {
    return "Only a platform administrator can open database tables.";
  }
  if (error === "not_ready") {
    return "The database table list is not ready because the server has not been updated yet.";
  }
  if (error === "in_use") {
    return "Other tables still reference these rows. This table was not changed.";
  }
  if (error === "blocked") {
    return message ?? "A reference table still points at a transaction table. Nothing was cleared.";
  }
  if (error === "not_found") {
    return "That table is not in the application database.";
  }
  if (error === "unavailable") {
    return "The server could not be reached.";
  }
  return "The database tables could not be loaded.";
}
