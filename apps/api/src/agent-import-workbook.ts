import {
  agentImportMaxRows,
  agentTemplateDefinition,
  type AgentTemplateKind,
  type ParsedCell,
  type ParsedImportRow,
  type TemplateColumn,
} from "@remit/contracts";
import ExcelJS from "exceljs";

export type WorkbookRead = { ok: true; agents: ParsedImportRow[]; registrations: ParsedImportRow[]; skipped: number } | { ok: false; message: string };

export function workbookRisk(bytes: Buffer, fileName: string): string | null {
  const lowerName = fileName.trim().toLowerCase();
  if (!lowerName.endsWith(".xlsx") || lowerName.includes(".xlsm")) {
    return "Upload a .xlsx file. Macro-enabled workbooks are not accepted.";
  }
  if (bytes.length === 0 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return "Upload a .xlsx file. Macro-enabled workbooks are not accepted.";
  }
  const names = zipEntryNames(bytes);
  if (!names) {
    return "Upload a .xlsx file. Macro-enabled workbooks are not accepted.";
  }
  const lower = names.map((name) => name.toLowerCase());
  if (!lower.includes("[content_types].xml") || !lower.includes("xl/workbook.xml")) {
    return "Upload a .xlsx file. Macro-enabled workbooks are not accepted.";
  }
  if (lower.some((name) => name.includes("vbaproject") || name.includes("macrosheet"))) {
    return "Macro-enabled workbooks are not accepted.";
  }
  if (lower.some((name) => name.includes("externallink"))) {
    return "This workbook links to another file. Import does not follow external links.";
  }
  return null;
}

export async function readAgentWorkbook(kind: AgentTemplateKind, bytes: Buffer): Promise<WorkbookRead> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  } catch {
    return { ok: false, message: "Upload a .xlsx file. Macro-enabled workbooks are not accepted." };
  }
  const definition = agentTemplateDefinition(kind);
  const identity = book.getWorksheet("Template");
  if (!identity || String(identity.getCell("B1").value ?? "") !== definition.templateType) {
    return { ok: false, message: "This workbook is a different template type." };
  }
  if (Number(identity.getCell("B2").value) !== definition.version) {
    return { ok: false, message: "This workbook uses a template version this import does not accept." };
  }
  const agents = book.getWorksheet("Agents");
  const registrations = book.getWorksheet("Registrations");
  if (!agents || !registrations) {
    return { ok: false, message: "This workbook does not match the template." };
  }
  const agentHeaders = headerProblem(agents, definition.agentColumns, kind);
  if (agentHeaders) {
    return { ok: false, message: agentHeaders };
  }
  const registrationHeaders = headerProblem(registrations, definition.registrationColumns, kind);
  if (registrationHeaders) {
    return { ok: false, message: registrationHeaders };
  }
  const formula = formulaAddress(agents) ?? formulaAddress(registrations);
  if (formula) {
    return { ok: false, message: `Import data contains a formula in ${formula}. Enter values as text.` };
  }
  const agentRows = readSheet(agents, definition.agentColumns);
  const registrationRows = readSheet(registrations, definition.registrationColumns);
  if (!agentRows || !registrationRows) {
    return { ok: false, message: "This workbook links to another file. Import does not follow external links." };
  }
  if (agentRows.rows.length > agentImportMaxRows || registrationRows.rows.length > agentImportMaxRows) {
    return { ok: false, message: `This workbook has more than ${agentImportMaxRows} rows on an import sheet.` };
  }
  return {
    ok: true,
    agents: agentRows.rows,
    registrations: registrationRows.rows,
    skipped: agentRows.skipped + registrationRows.skipped,
  };
}

function headerProblem(sheet: ExcelJS.Worksheet, columns: TemplateColumn[], kind: AgentTemplateKind): string | null {
  const mismatch = kind === "sub-agent"
    ? "This workbook does not match the template. A sub-agent import uses the main agent you have open and cannot choose another parent."
    : "This workbook does not match the template.";
  for (let index = 0; index < columns.length; index += 1) {
    if (cellText(sheet.getRow(1).getCell(index + 1)).text !== columns[index]?.header) {
      return mismatch;
    }
  }
  if (cellText(sheet.getRow(1).getCell(columns.length + 1)).text.trim().length > 0) {
    return mismatch;
  }
  return null;
}

function formulaAddress(sheet: ExcelJS.Worksheet): string | null {
  let found: string | null = null;
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (found || row.number === 1) {
      return;
    }
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (found) {
        return;
      }
      const value = cell.value;
      if (cell.type === ExcelJS.ValueType.Formula || (value && typeof value === "object" && ("formula" in value || "sharedFormula" in value))) {
        found = `${sheet.name}!${cell.address}`;
      }
    });
  });
  return found;
}

function readSheet(sheet: ExcelJS.Worksheet, columns: TemplateColumn[]): { rows: ParsedImportRow[]; skipped: number } | null {
  const rows: ParsedImportRow[] = [];
  let skipped = 0;
  let previous = 1;
  let failed = false;
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (failed || row.number === 1) {
      return;
    }
    skipped += Math.max(0, row.number - previous - 1);
    previous = row.number;
    const cells: Record<string, ParsedCell> = {};
    for (let index = 0; index < columns.length; index += 1) {
      const column = columns[index];
      if (!column) {
        continue;
      }
      const parsed = cellText(row.getCell(index + 1));
      if (parsed.external) {
        failed = true;
        return;
      }
      cells[column.key] = { kind: parsed.kind, text: parsed.text };
    }
    rows.push({ excelRow: row.number, cells });
  });
  return failed ? null : { rows, skipped };
}

function cellText(cell: ExcelJS.Cell): { kind: ParsedCell["kind"]; text: string; external: boolean } {
  const value = cell.value;
  if (value && typeof value === "object" && "hyperlink" in value && typeof value.hyperlink === "string" && value.hyperlink.includes("[")) {
    return { kind: "text", text: "", external: true };
  }
  if (value === null || value === undefined) {
    return { kind: "empty", text: "", external: false };
  }
  if (typeof value === "string") {
    return { kind: "text", text: value, external: false };
  }
  if (typeof value === "number") {
    return { kind: "number", text: String(value), external: false };
  }
  if (typeof value === "boolean") {
    return { kind: "text", text: value ? "true" : "false", external: false };
  }
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return { kind: "date", text: `${value.getFullYear()}-${month}-${day}`, external: false };
  }
  if (typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return { kind: "text", text: value.richText.map((part) => part.text ?? "").join(""), external: false };
  }
  if (typeof value === "object" && "text" in value && typeof value.text === "string") {
    return { kind: "text", text: value.text, external: false };
  }
  return { kind: "text", text: cell.text ?? "", external: false };
}

function zipEntryNames(bytes: Buffer): string[] | null {
  let eocd = -1;
  const start = Math.max(0, bytes.length - 22 - 65535);
  for (let index = bytes.length - 22; index >= start; index -= 1) {
    if (bytes.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) {
    return null;
  }
  const count = bytes.readUInt16LE(eocd + 10);
  let cursor = bytes.readUInt32LE(eocd + 16);
  const names: string[] = [];
  let expanded = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== 0x02014b50) {
      return null;
    }
    const uncompressed = bytes.readUInt32LE(cursor + 24);
    if (uncompressed === 0xffffffff || uncompressed > 8 * 1024 * 1024) {
      return null;
    }
    expanded += uncompressed;
    if (expanded > 8 * 1024 * 1024) {
      return null;
    }
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extra = bytes.readUInt16LE(cursor + 30);
    const comment = bytes.readUInt16LE(cursor + 32);
    const nameStart = cursor + 46;
    if (nameStart + nameLength > bytes.length) {
      return null;
    }
    names.push(bytes.toString("utf8", nameStart, nameStart + nameLength));
    cursor = nameStart + nameLength + extra + comment;
  }
  return names;
}
