import {
  agentTemplateDefinition,
  agentTemplateInstructions,
  countryReferenceRows,
  legalRelationshipChoices,
  type AgentTemplateKind,
  type TemplateColumn,
} from "@remit/contracts";
import ExcelJS from "exceljs";

const preparedRows = 500;

export async function renderAgentTemplate(kind: AgentTemplateKind): Promise<Buffer> {
  const definition = agentTemplateDefinition(kind);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Same Soft";
  workbook.title = definition.fileName;

  const agents = workbook.addWorksheet("Agents");
  const registrations = workbook.addWorksheet("Registrations");
  const instructions = workbook.addWorksheet("Instructions");
  const examples = workbook.addWorksheet("Examples");
  const countries = workbook.addWorksheet("Countries");
  const template = workbook.addWorksheet("Template");

  writeColumns(agents, definition.agentColumns);
  writeColumns(registrations, definition.registrationColumns);
  writeInstructions(instructions, kind);
  writeExamples(examples, kind);
  const countryCount = writeCountries(countries);
  writeIdentity(template, kind);
  addChoices(agents as SheetWithLists, definition.agentColumns, countryCount);
  addChoices(registrations as SheetWithLists, definition.registrationColumns, countryCount);

  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}

function writeColumns(sheet: ExcelJS.Worksheet, columns: TemplateColumn[]): void {
  sheet.addRow(columns.map((column) => column.header));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  columns.forEach((column, index) => {
    const excelColumn = sheet.getColumn(index + 1);
    excelColumn.width = Math.min(42, Math.max(18, column.header.length + 4));
    excelColumn.numFmt = "@";
  });
  sheet.getRow(1).font = { bold: true };
}

function writeInstructions(sheet: ExcelJS.Worksheet, kind: AgentTemplateKind): void {
  sheet.getColumn(1).width = 120;
  for (const line of agentTemplateInstructions(kind)) {
    const row = sheet.addRow([line]);
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
  }
}

function writeExamples(sheet: ExcelJS.Worksheet, kind: AgentTemplateKind): void {
  const definition = agentTemplateDefinition(kind);
  const banner = sheet.addRow(["Examples only. This sheet is never imported."]);
  banner.font = { bold: true };
  sheet.addRow([]);
  sheet.addRow(definition.agentColumns.map((column) => column.header));
  for (const example of definition.agentExamples) {
    writeExampleRow(sheet, definition.agentColumns, example);
  }
  sheet.addRow([]);
  const registrationBanner = sheet.addRow(["Registration examples. This sheet is never imported."]);
  registrationBanner.font = { bold: true };
  sheet.addRow(definition.registrationColumns.map((column) => column.header));
  for (const example of definition.registrationExamples) {
    writeExampleRow(sheet, definition.registrationColumns, example);
  }
  definition.agentColumns.forEach((column, index) => {
    sheet.getColumn(index + 1).width = Math.min(42, Math.max(18, column.header.length + 4));
  });
}

function writeExampleRow(sheet: ExcelJS.Worksheet, columns: TemplateColumn[], example: Record<string, string>): void {
  const row = sheet.addRow(columns.map(() => ""));
  columns.forEach((column, index) => {
    const cell = row.getCell(index + 1);
    cell.numFmt = "@";
    cell.value = example[column.key] ?? "";
  });
}

function writeCountries(sheet: ExcelJS.Worksheet): number {
  sheet.addRow(["Code", "Name"]);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const rows = countryReferenceRows();
  for (const country of rows) {
    const row = sheet.addRow([country.code, country.name]);
    const code = row.getCell(1);
    code.numFmt = "@";
    code.value = country.code;
  }
  sheet.getColumn(1).width = 12;
  sheet.getColumn(2).width = 36;
  return rows.length;
}

function writeIdentity(sheet: ExcelJS.Worksheet, kind: AgentTemplateKind): void {
  const definition = agentTemplateDefinition(kind);
  sheet.addRow(["Template type", definition.templateType]);
  sheet.addRow(["Template version", definition.version]);
  sheet.addRow(["File name", definition.fileName]);
  sheet.addRow(["Import sheets", definition.importSheets.join(", ")]);
  sheet.addRow(["Ignored sheets", definition.ignoredSheets.join(", ")]);
  sheet.getColumn(1).width = 24;
  sheet.getColumn(2).width = 64;
}

type SheetWithLists = ExcelJS.Worksheet & {
  dataValidations: {
    add: (range: string, rule: {
      type: "list";
      allowBlank: boolean;
      formulae: string[];
      showErrorMessage: boolean;
      errorTitle: string;
      error: string;
    }) => void;
  };
};

function addChoices(sheet: SheetWithLists, columns: TemplateColumn[], countryCount: number): void {
  columns.forEach((column, index) => {
    const letter = columnLetter(index + 1);
    const range = `${letter}2:${letter}${preparedRows + 1}`;
    if (column.format === "country" && countryCount > 0) {
      sheet.dataValidations.add(range, {
        type: "list",
        allowBlank: true,
        formulae: [`Countries!$A$2:$A$${countryCount + 1}`],
        showErrorMessage: true,
        errorTitle: "Country",
        error: "Use an ISO two-letter code from the Countries sheet.",
      });
    }
    if (column.format === "relationship") {
      const list = legalRelationshipChoices.map((choice) => choice.label).join(",");
      sheet.dataValidations.add(range, {
        type: "list",
        allowBlank: true,
        formulae: [`"${list}"`],
        showErrorMessage: true,
        errorTitle: "Legal relationship",
        error: "Choose Branch of the main agent or Separately registered.",
      });
    }
  });
}

function columnLetter(index: number): string {
  let value = index;
  let letters = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}
