import { tableKind } from "@remit/contracts";

export const tableGroups = [
  { id: "transaction", label: "Transaction" },
  { id: "reference", label: "Reference" },
] as const;

export const fillGroups = [
  { id: "filled", label: "Non-empty" },
  { id: "empty", label: "Empty" },
  { id: "all", label: "All" },
] as const;

export type TableGroup = (typeof tableGroups)[number]["id"];
export type FillGroup = (typeof fillGroups)[number]["id"];

export type CountedTable = {
  name: string;
  rowCount: number;
};

export function tableInGroup(name: string, group: TableGroup): boolean {
  return tableKind(name) === group;
}

export function tableInFill(rowCount: number, fill: FillGroup): boolean {
  if (fill === "filled") {
    return rowCount > 0;
  }
  if (fill === "empty") {
    return rowCount === 0;
  }
  return true;
}

export function groupTableCount(tables: CountedTable[], group: TableGroup): number {
  return tables.filter((table) => tableInGroup(table.name, group)).length;
}

export function fillTableCount(tables: CountedTable[], group: TableGroup, fill: FillGroup): number {
  return tables.filter((table) => tableInGroup(table.name, group) && tableInFill(table.rowCount, fill)).length;
}
