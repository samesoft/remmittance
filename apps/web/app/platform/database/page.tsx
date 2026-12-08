"use client";

import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, DataTable, EmptyState, FilterBar, FormTabs, InlineAlert, PageHeader } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { LoadingState } from "../../ui/states";

type DatabaseTable = {
  name: string;
  rowCount: number;
};

type TableRows = {
  name: string;
  rowCount: number;
  columns: string[];
  rows: Array<Record<string, string | null>>;
  hiddenColumns: string[];
  limit: number;
};

type TabId = "filled" | "empty";

const previewTables: DatabaseTable[] = [
  { name: "country_catalog", rowCount: 2 },
  { name: "city_catalog", rowCount: 0 },
];

const previewRows: TableRows = {
  name: "country_catalog",
  rowCount: 2,
  columns: ["code", "name"],
  rows: [
    { code: "KE", name: "Kenya" },
    { code: "US", name: "United States" },
  ],
  hiddenColumns: [],
  limit: 200,
};

export default function DatabaseTablesPage() {
  const session = useSession();
  const [tables, setTables] = useState<DatabaseTable[]>(entryPreview ? previewTables : []);
  const [tab, setTab] = useState<TabId>("filled");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [rows, setRows] = useState<TableRows | null>(entryPreview ? null : null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(entryPreview);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [pending, setPending] = useState(false);
  const rowsRequest = useRef(0);

  useEffect(() => {
    if (entryPreview || !session.token) {
      return;
    }
    let active = true;
    setLoaded(false);
    void apiRequest<{ tables: DatabaseTable[] }>("/platform/database/tables", session.token).then((result) => {
      if (!active) {
        return;
      }
      setLoaded(true);
      if (!result.ok) {
        setTables([]);
        setError(failureText(result.error, result.message));
        return;
      }
      setTables(result.data.tables);
      setError("");
    });
    return () => {
      active = false;
    };
  }, [session.token]);

  const needle = query.trim().toLowerCase();
  const filled = tables.filter((table) => table.rowCount > 0);
  const empty = tables.filter((table) => table.rowCount === 0);
  const visible = (tab === "filled" ? filled : empty).filter((table) => table.name.includes(needle));
  const current = tables.find((table) => table.name === selected) ?? null;

  function chooseTab(next: TabId): void {
    setTab(next);
    const pool = next === "filled" ? filled : empty;
    if (selected && !pool.some((table) => table.name === selected)) {
      setSelected("");
      setRows(null);
      setConfirmName("");
    }
  }

  async function choose(table: DatabaseTable): Promise<void> {
    const request = rowsRequest.current + 1;
    rowsRequest.current = request;
    setSelected(table.name);
    setConfirmName("");
    setNotice("");
    setRows(null);
    if (table.rowCount === 0) {
      setRowsLoading(false);
      return;
    }
    if (entryPreview) {
      setRows(table.name === previewRows.name ? previewRows : null);
      return;
    }
    setRowsLoading(true);
    const result = await apiRequest<TableRows>(`/platform/database/tables/${encodeURIComponent(table.name)}`, session.token);
    if (rowsRequest.current !== request) {
      return;
    }
    setRowsLoading(false);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return;
    }
    setRows(result.data);
    setError("");
  }

  async function reload(): Promise<DatabaseTable[]> {
    if (entryPreview || !session.token) {
      return tables;
    }
    const result = await apiRequest<{ tables: DatabaseTable[] }>("/platform/database/tables", session.token);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return tables;
    }
    setTables(result.data.tables);
    setError("");
    return result.data.tables;
  }

  async function truncate(): Promise<void> {
    if (!current || confirmName !== current.name) {
      return;
    }
    setNotice("");
    setError("");
    if (entryPreview) {
      setTables((items) => items.map((table) => (table.name === current.name ? { ...table, rowCount: 0 } : table)));
      setRows(null);
      setConfirmName("");
      setTab("empty");
      setNotice("This preview does not change the database.");
      return;
    }
    setPending(true);
    const result = await apiRequest<{ name: string; rowCount: number }>(
      `/platform/database/tables/${encodeURIComponent(current.name)}/truncate`,
      session.token,
      { method: "POST", body: JSON.stringify({ confirmName }) },
    );
    setPending(false);
    if (!result.ok) {
      setError(failureText(result.error, result.message));
      return;
    }
    setRows(null);
    setConfirmName("");
    setTab("empty");
    setNotice(`${result.data.name} now has no rows.`);
    await reload();
  }

  return (
    <ListPage
      header={
        <PageHeader
          title="Database"
          description="Application tables, split into tables that have rows and tables that are empty. Select one table to read its rows or remove every row from that table only."
        />
      }
      filters={
        <FilterBar
          id="database-table-search"
          label="Find a table"
          value={query}
          onChange={setQuery}
          placeholder="Table name"
        />
      }
    >
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!loaded ? <LoadingState label="Loading tables." /> : null}
      <FormTabs
        label="Tables"
        tabs={[
          { id: "filled", label: `With rows (${filled.length})` },
          { id: "empty", label: `Empty (${empty.length})` },
        ]}
        value={tab}
        onChange={(id) => chooseTab(id as TabId)}
      />
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {loaded && visible.length === 0 ? (
          <EmptyState
            title={tab === "filled" ? "No tables with rows" : "No empty tables"}
            description={needle ? "No table name matches this search." : "Nothing is in this list."}
          />
        ) : null}
        {visible.length > 0 ? (
          <DataTable
            caption={tab === "filled" ? "Tables with rows" : "Tables with no rows"}
            columns={[
              { key: "name", header: "Table" },
              { key: "rows", header: "Rows", align: "end" },
            ]}
            rows={visible.map((table) => ({
              id: table.name,
              selected: table.name === selected,
              onSelect: () => void choose(table),
              cells: {
                name: table.name,
                rows: table.rowCount.toLocaleString("en-GB"),
              },
            }))}
          />
        ) : null}
      </div>
      {current ? (
        <section aria-label={`Selected table ${current.name}`}>
          <h2>{current.name}</h2>
          <p>{current.rowCount === 0 ? "This table has no rows." : `${current.rowCount.toLocaleString("en-GB")} rows.`}</p>
          {rowsLoading ? <LoadingState label={`Loading rows from ${current.name}.`} /> : null}
          {rows && rows.name === current.name && rows.hiddenColumns.length > 0 ? (
            <InlineAlert tone="info">Passwords, tokens, file bytes, and storage locations are not shown.</InlineAlert>
          ) : null}
          {rows && rows.name === current.name && rows.columns.length === 0 ? (
            <p>Every column in this table is hidden.</p>
          ) : null}
          {rows && rows.name === current.name && rows.columns.length > 0 ? (
            <>
              {rows.rowCount > rows.rows.length ? (
                <p>{`Showing ${rows.rows.length.toLocaleString("en-GB")} of ${rows.rowCount.toLocaleString("en-GB")} rows.`}</p>
              ) : null}
              <DataTable
                caption={`Rows in ${current.name}`}
                columns={rows.columns.map((column) => ({ key: column, header: column }))}
                rows={rows.rows.map((row, index) => ({
                  id: `${current.name}-${index}`,
                  cells: Object.fromEntries(rows.columns.map((column) => [column, row[column] ?? ""])),
                }))}
              />
            </>
          ) : null}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void truncate();
            }}
          >
            <p>Removing rows does not post a reversal. Other tables that still reference these rows keep this table unchanged.</p>
            <label className="ui-field" htmlFor="truncate-confirm">
              {`Type ${current.name} to remove every row`}
              <input
                id="truncate-confirm"
                value={confirmName}
                autoComplete="off"
                onChange={(event) => setConfirmName(event.target.value)}
              />
            </label>
            <Button type="submit" pending={pending} disabled={confirmName !== current.name}>
              {pending ? "Removing rows..." : "Remove every row"}
            </Button>
          </form>
        </section>
      ) : null}
    </ListPage>
  );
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
  if (error === "not_found") {
    return "That table is not in the application database.";
  }
  if (error === "unavailable") {
    return "The server could not be reached.";
  }
  return "The database tables could not be loaded.";
}
