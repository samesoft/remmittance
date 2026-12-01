import type { AgentImportPreviewRow } from "@remit/contracts";
import ExcelJS from "exceljs";

export function excelText(value: string): string {
  const text = value.replace(/[\r\n\t]/g, " ");
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

export async function renderImportErrorReport(rows: readonly AgentImportPreviewRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Same Soft";
  const sheet = workbook.addWorksheet("Row errors");
  const headers = ["Excel row", "Sheet", "Code", "Business name", "Status", "Issues"];
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const problems = rows.filter((row) => row.status === "blocked" || row.status === "warning" || (row.status === "imported" && row.issues.length > 0));
  const source = problems.length > 0 ? problems : [];
  if (source.length === 0) {
    writeTextRow(sheet, ["", "", "", "", "Ready", "No row errors."]);
  }
  for (const row of source) {
    writeTextRow(sheet, [
      String(row.excelRow),
      row.sheet,
      row.code,
      row.businessName,
      statusLabel(row.status),
      row.issues.join("; "),
    ]);
  }
  headers.forEach((_, index) => {
    const column = sheet.getColumn(index + 1);
    column.width = index === 5 ? 72 : 24;
    column.numFmt = "@";
  });
  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}

function writeTextRow(sheet: ExcelJS.Worksheet, values: string[]): void {
  const row = sheet.addRow(values.map(() => ""));
  values.forEach((value, index) => {
    const cell = row.getCell(index + 1);
    cell.numFmt = "@";
    cell.value = excelText(value);
  });
}

function statusLabel(status: AgentImportPreviewRow["status"]): string {
  if (status === "warning") {
    return "Ready with onboarding warnings";
  }
  if (status === "blocked") {
    return "Blocked";
  }
  if (status === "skipped") {
    return "Skipped";
  }
  if (status === "imported") {
    return "Imported";
  }
  return "Ready";
}
