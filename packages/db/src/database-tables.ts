import { tableKind, type TableKind } from "@remit/contracts";
import { Prisma, type PrismaClient } from "./generated/prisma/client";

const tableNamePattern = /^[a-z_][a-z0-9_]*$/;
const columnTypePattern = /^_?[a-z][a-z0-9_]*$/;

export type DatabaseTableSummary = {
  name: string;
  rowCount: number;
  lastEntry: string | null;
  kind: TableKind;
};

export type DatabaseColumn = {
  name: string;
  dataType: string;
  primaryKey: boolean;
};

export type DatabaseTableRows = {
  name: string;
  rowCount: number;
  columns: DatabaseColumn[];
  rows: Array<Record<string, string | null>>;
  hiddenColumns: string[];
  limit: number;
};

export type DatabaseTableClear = {
  name: string;
  rowCount: number;
  cascade: boolean;
};

export type DatabaseTransactionReset = {
  tables: string[];
};

export type DatabaseTableScript = {
  name: string;
  script: string;
};

export type DatabaseTablesResult<T> =
  | { status: "ok"; value: T }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "not_ready" }
  | { status: "invalid" }
  | { status: "in_use" }
  | { status: "blocked"; table: string };

export type DatabaseTablesRepository = {
  list(actorUserId: string): Promise<DatabaseTablesResult<DatabaseTableSummary[]>>;
  rows(actorUserId: string, tableName: string, limit: number): Promise<DatabaseTablesResult<DatabaseTableRows>>;
  truncate(actorUserId: string, tableName: string, cascade: boolean): Promise<DatabaseTablesResult<DatabaseTableClear>>;
  resetTransactions(actorUserId: string): Promise<DatabaseTablesResult<DatabaseTransactionReset>>;
  script(actorUserId: string, tableName: string): Promise<DatabaseTablesResult<DatabaseTableScript>>;
};

export function tablePreviewLimit(value: unknown): number {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : 20;
  if (!Number.isInteger(numeric)) {
    return 20;
  }
  return Math.min(200, Math.max(1, numeric));
}

export function isAppTableName(name: string): boolean {
  return tableNamePattern.test(name);
}

export function createDatabaseTables(prisma: PrismaClient): DatabaseTablesRepository {
  return {
    async list(actorUserId) {
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>`
          SELECT app.database_table_catalog(${actorUserId}::uuid) AS result
        `;
        return { status: "ok", value: presentCatalog(readJson(rows[0]?.result)) };
      } catch (error) {
        const mapped = mapDatabaseTablesError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async rows(actorUserId, tableName, limit) {
      if (!isAppTableName(tableName)) {
        return { status: "invalid" };
      }
      const safeLimit = tablePreviewLimit(limit);
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>(Prisma.sql`
          SELECT app.database_table_rows(${actorUserId}::uuid, ${tableName}, ${safeLimit}) AS result
        `);
        const value = presentRows(readJson(rows[0]?.result), tableName);
        if (!value) {
          return { status: "invalid" };
        }
        return { status: "ok", value };
      } catch (error) {
        const mapped = mapDatabaseTablesError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async truncate(actorUserId, tableName, cascade) {
      if (!isAppTableName(tableName)) {
        return { status: "invalid" };
      }
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>(Prisma.sql`
          SELECT app.truncate_database_table(${actorUserId}::uuid, ${tableName}, ${cascade}) AS result
        `);
        const raw = readJson(rows[0]?.result);
        const record = recordOf(raw);
        const name = typeof record?.name === "string" ? record.name : tableName;
        if (!isAppTableName(name)) {
          return { status: "invalid" };
        }
        return { status: "ok", value: { name, rowCount: 0, cascade: record?.cascade === true } };
      } catch (error) {
        const mapped = mapDatabaseTablesError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async script(actorUserId, tableName) {
      if (!isAppTableName(tableName)) {
        return { status: "invalid" };
      }
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>(Prisma.sql`
          SELECT app.database_table_script(${actorUserId}::uuid, ${tableName}) AS result
        `);
        const value = presentScript(readJson(rows[0]?.result), tableName);
        if (!value) {
          return { status: "invalid" };
        }
        return { status: "ok", value };
      } catch (error) {
        const mapped = mapDatabaseTablesError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },

    async resetTransactions(actorUserId) {
      try {
        const rows = await prisma.$queryRaw<Array<{ result: unknown }>>`
          SELECT app.reset_transaction_tables(${actorUserId}::uuid) AS result
        `;
        const record = recordOf(readJson(rows[0]?.result));
        const tables = stringList(record?.tables);
        if (!tables) {
          return { status: "invalid" };
        }
        return { status: "ok", value: { tables } };
      } catch (error) {
        const mapped = mapDatabaseTablesError(error);
        if (mapped) {
          return mapped;
        }
        throw error;
      }
    },
  };
}

function readJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function presentCatalog(value: unknown): DatabaseTableSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const tables: DatabaseTableSummary[] = [];
  for (const item of value) {
    const record = recordOf(item);
    const name = typeof record?.name === "string" ? record.name : "";
    const rowCount = wholeNumber(record?.rowCount);
    const lastEntry = record?.lastEntry === null || record?.lastEntry === undefined
      ? null
      : typeof record.lastEntry === "string" && record.lastEntry.length > 0 && record.lastEntry.length < 40
        ? record.lastEntry
        : undefined;
    if (!isAppTableName(name) || rowCount === undefined || lastEntry === undefined) {
      continue;
    }
    const reported = record?.kind === "transaction" || record?.kind === "reference" ? record.kind : tableKind(name);
    tables.push({ name, rowCount, lastEntry, kind: reported });
  }
  return tables;
}

const scriptHeader = /^CREATE TABLE app\.(?:"([a-z_][a-z0-9_]*)"|([a-z_][a-z0-9_]*)) \(\n/;

export function presentScript(value: unknown, tableName: string): DatabaseTableScript | undefined {
  const record = recordOf(value);
  if (!record || !isAppTableName(tableName)) {
    return undefined;
  }
  const name = typeof record.name === "string" ? record.name : "";
  const script = typeof record.script === "string" ? record.script.replace(/\r\n/g, "\n") : "";
  const header = scriptHeader.exec(script);
  const headerName = header?.[1] ?? header?.[2];
  if (name !== tableName || headerName !== tableName || script.length === 0 || script.length > 200_000 || script.includes("\u0000")) {
    return undefined;
  }
  return { name, script };
}

export function presentRows(value: unknown, tableName: string): DatabaseTableRows | undefined {
  const record = recordOf(value);
  if (!record) {
    return undefined;
  }
  const name = typeof record.name === "string" ? record.name : tableName;
  const rowCount = wholeNumber(record.rowCount);
  const limit = wholeNumber(record.limit);
  const columns = presentColumns(record.columns);
  const hiddenColumns = stringList(record.hiddenColumns);
  if (!isAppTableName(name) || rowCount === undefined || limit === undefined || !columns || !hiddenColumns) {
    return undefined;
  }
  if (!Array.isArray(record.rows)) {
    return undefined;
  }
  const rows: Array<Record<string, string | null>> = [];
  for (const item of record.rows) {
    const row = recordOf(item);
    if (!row) {
      return undefined;
    }
    const cells: Record<string, string | null> = {};
    for (const column of columns) {
      const cell = cellText(row[column.name]);
      cells[column.name] = cell === undefined ? "" : cell;
    }
    rows.push(cells);
  }
  return { name, rowCount, columns, rows, hiddenColumns, limit };
}

function presentColumns(value: unknown): DatabaseColumn[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  if (value.every((item) => typeof item === "string")) {
    if (!value.every((item) => isAppTableName(item))) {
      return undefined;
    }
    return value.map((name) => ({ name, dataType: "text", primaryKey: false }));
  }
  const columns: DatabaseColumn[] = [];
  for (const item of value) {
    const record = recordOf(item);
    const name = typeof record?.name === "string" ? record.name : "";
    const dataType = typeof record?.dataType === "string" ? record.dataType : "";
    if (!isAppTableName(name) || !columnTypePattern.test(dataType)) {
      return undefined;
    }
    columns.push({
      name,
      dataType: dataType.startsWith("_") ? `${dataType.slice(1)}[]` : dataType,
      primaryKey: record?.primaryKey === true,
    });
  }
  return columns;
}

function cellText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && isAppTableName(item))) {
    return undefined;
  }
  return value;
}

function wholeNumber(value: unknown): number | undefined {
  const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    return undefined;
  }
  return numeric;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function mapDatabaseTablesError(error: unknown): DatabaseTablesResult<never> | undefined {
  const text = error instanceof Error ? error.message : "";
  if (/42883|42P01/.test(text) || (/database_table_(catalog|rows|script)|truncate_database_table|reset_transaction_tables/.test(text) && /does not exist/.test(text))) {
    return { status: "not_ready" };
  }
  if (/42501|\bforbidden\b/.test(text)) {
    return { status: "forbidden" };
  }
  const blocked = text.match(/\bblocked:([a-z_][a-z0-9_]*)/);
  if (blocked?.[1] && isAppTableName(blocked[1])) {
    return { status: "blocked", table: blocked[1] };
  }
  if (/23503|\bin_use\b/.test(text)) {
    return { status: "in_use" };
  }
  if (/P0002|\bnot_found\b/.test(text)) {
    return { status: "not_found" };
  }
  if (/\bnot_ready\b/.test(text)) {
    return { status: "not_ready" };
  }
  if (/22023|\binvalid\b/.test(text)) {
    return { status: "invalid" };
  }
  return undefined;
}
