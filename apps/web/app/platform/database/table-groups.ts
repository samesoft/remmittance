export const tableGroups = [
  { id: "filled", label: "Non-empty tables" },
  { id: "empty", label: "Empty tables" },
  { id: "all", label: "All tables" },
] as const;

export type TableGroup = (typeof tableGroups)[number]["id"];

export function tableInGroup(rowCount: number, group: TableGroup): boolean {
  if (group === "filled") {
    return rowCount > 0;
  }
  if (group === "empty") {
    return rowCount === 0;
  }
  return true;
}
