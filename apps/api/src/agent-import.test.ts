import assert from "node:assert/strict";
import test from "node:test";
import {
  agentTemplateDefinition,
  classifyAgentImport,
  importAuditMetadata,
  matchPublishedRequirement,
  type AgentImportPayload,
  type ParsedImportRow,
  type PublishedRequirementVersion,
} from "@remit/contracts";
import { runImportCommit, type AgentImportRepository, type ImportCommitTx, type StoredBatch } from "@remit/db";
import type { Principal } from "@remit/db";
import ExcelJS from "exceljs";
import { buildApp } from "./server";
import type { Authenticated } from "./authenticate";
import { excelText, renderImportErrorReport } from "./agent-import-report";
import { readAgentWorkbook, workbookRisk } from "./agent-import-workbook";
import { renderAgentTemplate } from "./agent-template-workbook";

const membershipId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const mainAgentId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function principal(role: Principal["memberships"][number]["role"] | "PLATFORM_ADMIN"): Principal {
  return {
    appUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    authUserId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    platformRoles: role === "PLATFORM_ADMIN" ? ["PLATFORM_ADMIN"] : [],
    memberships: role === "PLATFORM_ADMIN" ? [] : [{
      id: membershipId,
      mainAgentId,
      subAgentId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      businessName: "Northwind Exchange Limited",
      branchName: "Harbor Desk",
      role,
    }],
  };
}

const keRule: PublishedRequirementVersion = {
  id: "11111111-1111-4111-8111-111111111111",
  versionNumber: 1,
  countryCode: "KE",
  region: null,
  basis: "BUSINESS_REGISTRATION",
  entityType: "MAIN_AGENT",
  legalRelationship: null,
  noDocumentsRequired: false,
  items: [
    { kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" },
    { kind: "DOCUMENT", code: "CERTIFICATE", requirement: "REQUIRED" },
  ],
};

const tzRule: PublishedRequirementVersion = {
  ...keRule,
  id: "22222222-2222-4222-8222-222222222222",
  countryCode: "TZ",
  noDocumentsRequired: true,
  items: [{ kind: "REGISTRATION", code: "TAX_ID", requirement: "OPTIONAL" }],
};

const coastRule: PublishedRequirementVersion = {
  ...keRule,
  id: "33333333-3333-4333-8333-333333333333",
  versionNumber: 2,
  region: "Coast",
  items: [{ kind: "REGISTRATION", code: "COUNTY_PERMIT", requirement: "REQUIRED" }],
};

function mainRow(excelRow: number, values: Record<string, string>, numeric: string[] = []): ParsedImportRow {
  return parsedRow("main-agent", excelRow, values, numeric);
}

function parsedRow(
  kind: "main-agent" | "sub-agent",
  excelRow: number,
  values: Record<string, string>,
  numeric: string[] = [],
): ParsedImportRow {
  const cells: ParsedImportRow["cells"] = {};
  for (const column of agentTemplateDefinition(kind).agentColumns) {
    const text = values[column.key] ?? "";
    cells[column.key] = text.length === 0
      ? { kind: "empty", text: "" }
      : { kind: numeric.includes(column.key) ? "number" : "text", text };
  }
  return { excelRow, cells };
}

function registrationRow(excelRow: number, values: Record<string, string>): ParsedImportRow {
  const cells: ParsedImportRow["cells"] = {};
  for (const column of agentTemplateDefinition("main-agent").registrationColumns) {
    const text = values[column.key] ?? "";
    cells[column.key] = text.length === 0 ? { kind: "empty", text: "" } : { kind: "text", text };
  }
  return { excelRow, cells };
}

const validMain = {
  code: "NORTH",
  legalName: "North Wind Ltd",
  tradingName: "",
  countryCode: "KE",
  addressLine1: "1 Road",
  addressLine2: "",
  locality: "Nairobi",
  region: "",
  postalCode: "00100",
  email: "ops@north.example",
  phone: "+254700000001",
};

test("a default covers a country that has no rule of its own", () => {
  const fallback = matchPublishedRequirement([{ ...keRule, id: "44444444-4444-4444-8444-444444444444", countryCode: "" }], {
    countryCode: "TZ",
    region: null,
    entityType: "MAIN_AGENT",
    legalRelationship: null,
  });
  assert.equal(fallback.rule?.countryCode, "");
  const specific = matchPublishedRequirement([keRule, { ...keRule, id: "44444444-4444-4444-8444-444444444444", countryCode: "" }], {
    countryCode: "KE",
    region: null,
    entityType: "MAIN_AGENT",
    legalRelationship: null,
  });
  assert.equal(specific.rule?.id, keRule.id);
});

test("published region rules win over the country rule", () => {
  const matched = matchPublishedRequirement([keRule, coastRule], {
    countryCode: "KE",
    region: "Coast",
    entityType: "MAIN_AGENT",
    legalRelationship: null,
  });
  assert.deepEqual(matched.publishedRegions, ["Coast"]);
  assert.equal(matched.rule?.id, coastRule.id);
  const blank = matchPublishedRequirement([keRule, coastRule], {
    countryCode: "KE",
    region: null,
    entityType: "MAIN_AGENT",
    legalRelationship: null,
  });
  assert.equal(blank.rule?.id, keRule.id);
});

test("mixed-country rows keep their own requirement outcome", () => {
  const classified = classifyAgentImport({
    kind: "main-agent",
    agents: [
      mainRow(2, validMain),
      mainRow(3, { ...validMain, code: "SOUTH", legalName: "South Wind Ltd", countryCode: "TZ", locality: "Dar" }),
      mainRow(4, { ...validMain, code: "0012", postalCode: "0012" }, ["code"]),
    ],
    registrations: [
      registrationRow(2, {
        code: "SOUTH",
        registrationType: "NOT_A_RULE",
        issuingAuthority: "Registrar",
        identifier: "SECRET-REG-99",
        issuedOn: "",
        expiresOn: "",
        jurisdictionCountry: "",
        jurisdictionRegion: "",
      }),
    ],
    existingCodes: [],
    parentIdentifiers: [],
    versions: [keRule, tzRule],
    skipped: 1,
  });
  const kenya = classified.rows.find((row) => row.code === "NORTH");
  const tanzania = classified.rows.find((row) => row.code === "SOUTH");
  const numeric = classified.rows.find((row) => row.code === "0012");
  assert.equal(kenya?.status, "warning");
  assert.match(kenya?.issues.join(" ") ?? "", /CERTIFICATE/);
  assert.equal(tanzania?.status, "blocked");
  assert.match(tanzania?.issues.join(" ") ?? "", /does not apply/);
  assert.equal(JSON.stringify(classified).includes("SECRET-REG-99"), false);
  assert.equal(numeric?.status, "blocked");
  assert.match(numeric?.issues.join(" ") ?? "", /stored as text/);
  assert.equal(classified.totals.skipped, 1);
});

test("repeated workbook codes and existing codes block every conflicting row", () => {
  const classified = classifyAgentImport({
    kind: "main-agent",
    agents: [mainRow(2, validMain), mainRow(3, { ...validMain, legalName: "Other North" }), mainRow(4, { ...validMain, code: "TAKEN", legalName: "Taken Ltd" })],
    registrations: [],
    existingCodes: ["TAKEN"],
    parentIdentifiers: [],
    versions: [{ ...keRule, noDocumentsRequired: true, items: [] }],
    skipped: 0,
  });
  assert.equal(classified.rows.filter((row) => row.code === "NORTH").every((row) => row.status === "blocked"), true);
  assert.match(classified.rows.find((row) => row.code === "TAKEN")?.issues.join(" ") ?? "", /does not change an existing agent/);
  assert.equal(classified.rows.every((row) => row.payload === null), true);
});

test("a branch cannot copy the parent registration or choose a legal name", () => {
  const branch = parsedRow("sub-agent", 2, {
    code: "0012",
    outletName: "Harbor Desk",
    legalRelationship: "Branch of the main agent",
    countryCode: "KE",
    addressLine1: "12 Market Lane",
    addressLine2: "",
    locality: "Mombasa",
    region: "",
    postalCode: "0012",
    email: "desk@north.example",
    phone: "+254700000012",
    legalName: "Should Not Be Set",
  });
  const separate = parsedRow("sub-agent", 3, {
    code: "HARBOR",
    outletName: "Harbor Correspondent",
    legalRelationship: "Separately registered",
    countryCode: "KE",
    addressLine1: "4 Port Avenue",
    addressLine2: "",
    locality: "Mombasa",
    region: "",
    postalCode: "80100",
    email: "legal@harbor.example",
    phone: "+254700000013",
    legalName: "",
  });
  const classified = classifyAgentImport({
    kind: "sub-agent",
    agents: [branch, separate],
    registrations: [registrationRow(2, {
      code: "0012",
      registrationType: "BUSINESS_REGISTRATION",
      issuingAuthority: "Registrar",
      identifier: "PARENT-1",
      issuedOn: "2020-01-15",
      expiresOn: "",
      jurisdictionCountry: "KE",
      jurisdictionRegion: "",
    })],
    existingCodes: [],
    parentIdentifiers: ["PARENT-1"],
    versions: [{
      ...keRule,
      basis: "OUTLET_OPERATION",
      entityType: "SUB_AGENT",
      legalRelationship: "BRANCH_OF_MAIN_AGENT",
      noDocumentsRequired: true,
      items: [{ kind: "REGISTRATION", code: "BUSINESS_REGISTRATION", requirement: "OPTIONAL" }],
    }],
    skipped: 0,
  });
  const outlet = classified.rows.find((row) => row.code === "0012");
  const missingName = classified.rows.find((row) => row.code === "HARBOR");
  assert.equal(outlet?.status, "blocked");
  assert.match(outlet?.issues.join(" ") ?? "", /legal name blank|parent/);
  assert.equal(missingName?.status, "blocked");
  assert.match(missingName?.issues.join(" ") ?? "", /legal name/);
  assert.equal(outlet?.businessName, "Harbor Desk");
});

test("a missing activation document warns and a missing region blocks", () => {
  const warned = classifyAgentImport({
    kind: "main-agent",
    agents: [mainRow(2, validMain)],
    registrations: [],
    existingCodes: [],
    parentIdentifiers: [],
    versions: [keRule],
    skipped: 0,
  });
  assert.equal(warned.rows[0]?.status, "warning");
  assert.equal(warned.rows[0]?.payload?.countryCode, "KE");
  const blocked = classifyAgentImport({
    kind: "main-agent",
    agents: [mainRow(5, { ...validMain, code: "COAST", region: "" })],
    registrations: [],
    existingCodes: [],
    parentIdentifiers: [],
    versions: [keRule, coastRule],
    skipped: 0,
  });
  assert.equal(blocked.rows[0]?.status, "blocked");
  assert.match(blocked.rows[0]?.issues.join(" ") ?? "", /region/);
});

test("audit metadata names the batch and the count only", () => {
  const metadata = importAuditMetadata("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "main-agent", 2);
  assert.deepEqual(Object.keys(metadata).sort(), ["batchId", "createdCount", "kind"]);
});

test("the downloaded template can be filled and read back with leading zeros", async () => {
  const bytes = await fillWorkbook("main-agent", [validMain], []);
  const read = await readAgentWorkbook("main-agent", bytes);
  assert.equal(read.ok, true);
  if (!read.ok) {
    return;
  }
  assert.equal(read.agents.length, 1);
  assert.equal(read.agents[0]?.cells.code?.text, "NORTH");
  const blank = await renderAgentTemplate("main-agent");
  const blankRead = await readAgentWorkbook("main-agent", Buffer.from(blank));
  assert.equal(blankRead.ok, true);
  if (blankRead.ok) {
    assert.equal(blankRead.agents.length, 0);
  }
  const subBytes = await fillWorkbook("sub-agent", [{
    code: "0012",
    outletName: "Harbor Desk",
    legalRelationship: "Branch of the main agent",
    countryCode: "KE",
    addressLine1: "12 Market Lane",
    addressLine2: "",
    locality: "Mombasa",
    region: "",
    postalCode: "0012",
    email: "desk@north.example",
    phone: "+254700000012",
    legalName: "",
  }], []);
  const subRead = await readAgentWorkbook("sub-agent", subBytes);
  assert.equal(subRead.ok, true);
  if (subRead.ok) {
    assert.equal(subRead.agents[0]?.cells.code?.text, "0012");
    assert.equal(subRead.agents[0]?.cells.code?.kind, "text");
  }
});

test("formulas, macros, external links, and a parent column are rejected", async () => {
  const formula = await fillWorkbook("main-agent", [validMain], []);
  const formulaBook = new ExcelJS.Workbook();
  await formulaBook.xlsx.load(formula as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  formulaBook.getWorksheet("Agents")!.getCell("A2").value = { formula: "1+1", result: 2 };
  const formulaBytes = Buffer.from(await formulaBook.xlsx.writeBuffer());
  const formulaRead = await readAgentWorkbook("main-agent", formulaBytes);
  assert.equal(formulaRead.ok, false);
  if (!formulaRead.ok) {
    assert.match(formulaRead.message, /formula/);
  }

  const parent = await fillWorkbook("sub-agent", [], []);
  const parentBook = new ExcelJS.Workbook();
  await parentBook.xlsx.load(parent as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  parentBook.getWorksheet("Agents")!.getCell("L1").value = "Parent main agent";
  const parentRead = await readAgentWorkbook("sub-agent", Buffer.from(await parentBook.xlsx.writeBuffer()));
  assert.equal(parentRead.ok, false);
  if (!parentRead.ok) {
    assert.match(parentRead.message, /cannot choose another parent/);
  }

  assert.match(workbookRisk(zip([
    { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
    { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
    { name: "xl/vbaProject.bin", data: Buffer.from("macro") },
  ]), "agents.xlsx") ?? "", /Macro-enabled/);
  assert.match(workbookRisk(zip([
    { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
    { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
    { name: "xl/externalLinks/externalLink1.xml", data: Buffer.from("<external/>") },
  ]), "agents.xlsx") ?? "", /does not follow external links/);
});

test("the error report stores user values as text", async () => {
  assert.equal(excelText("=1+1"), "'=1+1");
  const bytes = await renderImportErrorReport([{
    excelRow: 2,
    sheet: "Agents",
    code: "=1+1",
    businessName: "+North",
    status: "blocked",
    issues: ["Enter the legal name."],
  }]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  const cell = book.getWorksheet("Row errors")!.getCell("C2");
  assert.equal(cell.value, "'=1+1");
  assert.equal(typeof cell.value, "string");
  assert.equal(cell.numFmt, "@");
  assert.equal(book.getWorksheet("Row errors")!.getCell("D2").value, "'+North");
});

test("confirming a batch twice creates each ready row once", async () => {
  const payload: AgentImportPayload = {
    code: "NORTH",
    businessName: "North Wind Ltd",
    legalName: "North Wind Ltd",
    tradingName: null,
    outletName: null,
    legalRelationship: null,
    email: "ops@north.example",
    phone: "+254700000001",
    addressLine1: "1 Road",
    addressLine2: null,
    locality: "Nairobi",
    region: null,
    postalCode: "00100",
    countryCode: "KE",
    registrations: [],
  };
  const batch: StoredBatch = {
    id: "99999999-9999-4999-8999-999999999999",
    kind: "main-agent",
    mainAgentId: null,
    destinationName: "Platform Holdings",
    status: "VALIDATED",
    retainUntil: new Date(Date.now() + 60_000),
    result: null,
    rows: [
      { excelRow: 2, sheet: "Agents", code: "NORTH", businessName: "North Wind Ltd", status: "ready", issues: [], payload },
      { excelRow: 3, sheet: "Agents", code: "TAKEN", businessName: "Taken Ltd", status: "warning", issues: ["Upload CERTIFICATE during onboarding before activation. Import does not accept evidence files."], payload: { ...payload, code: "TAKEN", businessName: "Taken Ltd", legalName: "Taken Ltd" } },
      { excelRow: 4, sheet: "Agents", code: "BAD", businessName: "Bad Ltd", status: "blocked", issues: ["Enter the locality."], payload: null },
    ],
  };
  const state = memoryCommit(batch);
  const first = await runImportCommit(state.tx, {
    batchId: batch.id,
    actorUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    kind: "main-agent",
    mainAgentId: null,
  });
  const second = await runImportCommit(state.tx, {
    batchId: batch.id,
    actorUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    kind: "main-agent",
    mainAgentId: null,
  });
  assert.equal(first.status, "ok");
  assert.equal(second.status, "ok");
  if (first.status === "ok" && second.status === "ok") {
    assert.equal(first.value.imported, 1);
    assert.deepEqual(second.value, first.value);
    assert.equal(state.inserts(), 1);
    assert.equal(first.value.rows.find((row) => row.code === "TAKEN")?.status, "blocked");
    assert.equal(first.value.rows.find((row) => row.code === "BAD")?.status, "blocked");
  }
  const metadata = JSON.stringify(state.audits());
  assert.equal(metadata.includes("SECRET"), false);
  assert.equal(metadata.includes("registrations"), false);
});

test("validation does not create agents and authorization follows the template", async () => {
  const repo = fakeRepository();
  const platform = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: principal("PLATFORM_ADMIN") }),
    agentImports: repo,
  });
  const mainAdmin = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: principal("MAIN_ADMIN") }),
    agentImports: repo,
  });
  try {
    const bytes = await fillWorkbook("main-agent", [validMain], [{
      code: "NORTH",
      registrationType: "BUSINESS_REGISTRATION",
      issuingAuthority: "Registrar",
      identifier: "SECRET-REG-99",
      issuedOn: "2020-01-15",
      expiresOn: "",
      jurisdictionCountry: "KE",
      jurisdictionRegion: "",
    }]);
    const uploaded = await platform.inject({
      method: "POST",
      url: "/platform/agent-imports",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "x-file-name": "same-soft-main-agents-v1.xlsx",
      },
      payload: bytes,
    });
    assert.equal(uploaded.statusCode, 200);
    assert.equal(uploaded.json().destinationName, "Platform Holdings");
    assert.equal(uploaded.json().totals.ready + uploaded.json().totals.warning, 1);
    assert.equal(JSON.stringify(uploaded.json()).includes("SECRET-REG-99"), false);
    assert.equal(repo.saves, 1);
    assert.equal(repo.commits, 0);

    const denied = await mainAdmin.inject({
      method: "POST",
      url: "/platform/agent-imports",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "x-file-name": "same-soft-main-agents-v1.xlsx",
      },
      payload: bytes,
    });
    assert.equal(denied.statusCode, 403);

    const subBytes = await fillWorkbook("sub-agent", [{
      code: "0012",
      outletName: "Harbor Desk",
      legalRelationship: "Branch of the main agent",
      countryCode: "KE",
      addressLine1: "12 Market Lane",
      addressLine2: "",
      locality: "Mombasa",
      region: "",
      postalCode: "0012",
      email: "desk@north.example",
      phone: "+254700000012",
      legalName: "",
    }], []);
    const sub = await mainAdmin.inject({
      method: "POST",
      url: "/agent/sub-agent-imports",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "x-file-name": "same-soft-sub-agents-v1.xlsx",
        "x-membership-id": membershipId,
      },
      payload: subBytes,
    });
    assert.equal(sub.statusCode, 200);
    assert.equal(repo.destinationIds.at(-1), mainAgentId);
    assert.equal(sub.json().rows[0].businessName, "Harbor Desk");
  } finally {
    await platform.close();
    await mainAdmin.close();
  }
});

function fakeRepository(): AgentImportRepository & { saves: number; commits: number; destinationIds: Array<string | null> } {
  const repo = {
    saves: 0,
    commits: 0,
    destinationIds: [] as Array<string | null>,
    async purgeExpired() {},
    async context(input: { mainAgentId: string | null; kind: "main-agent" | "sub-agent" }) {
      repo.destinationIds.push(input.mainAgentId);
      return {
        destinationName: input.kind === "sub-agent" ? "Northwind Exchange Limited" : "Platform Holdings",
        active: true,
        existingCodes: [],
        parentIdentifiers: [],
        versions: [{ ...keRule, noDocumentsRequired: true, items: [{ kind: "REGISTRATION" as const, code: "BUSINESS_REGISTRATION", requirement: "OPTIONAL" as const }] }],
      };
    },
    async save() {
      repo.saves += 1;
    },
    async commit() {
      repo.commits += 1;
      return { status: "not_found" as const };
    },
    async report() {
      return [];
    },
  };
  return repo;
}

function memoryCommit(initial: StoredBatch): { tx: ImportCommitTx; inserts: () => number; audits: () => unknown[] } {
  let batch = initial;
  const created: string[] = [];
  const audits: unknown[] = [];
  let inserts = 0;
  const tx: ImportCommitTx = {
    async lockBatch() {
      return batch;
    },
    async lockDestination() {
      return { name: batch.destinationName, active: true };
    },
    async deleteBatch() {},
    async insertDraft(_kind, _mainAgentId, _actor, payload) {
      if (payload.code === "TAKEN" || created.includes(payload.code)) {
        return "duplicate";
      }
      inserts += 1;
      created.push(payload.code);
      return { id: `10000000-0000-4000-8000-00000000000${inserts}`, mainAgentId: `10000000-0000-4000-8000-00000000000${inserts}` };
    },
    async markCommitted(batchId, destinationName, rows) {
      batch = {
        ...batch,
        status: "COMMITTED",
        destinationName,
        rows: rows.map((row) => ({ ...row, payload: null })),
        result: {
          batchId,
          destinationName,
          imported: rows.filter((row) => row.status === "imported").length,
          blocked: rows.filter((row) => row.status === "blocked").length,
          rows,
        },
      };
    },
    async audit(input) {
      audits.push(input);
    },
  };
  return { tx, inserts: () => inserts, audits: () => audits };
}

async function fillWorkbook(
  kind: "main-agent" | "sub-agent",
  agents: Array<Record<string, string>>,
  registrations: Array<Record<string, string>>,
): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await renderAgentTemplate(kind)) as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  writeRows(book.getWorksheet("Agents")!, agentTemplateDefinition(kind).agentColumns.map((column) => column.key), agents);
  writeRows(book.getWorksheet("Registrations")!, agentTemplateDefinition(kind).registrationColumns.map((column) => column.key), registrations);
  return Buffer.from(await book.xlsx.writeBuffer());
}

function writeRows(sheet: ExcelJS.Worksheet, keys: string[], rows: Array<Record<string, string>>): void {
  rows.forEach((row, index) => {
    const excelRow = sheet.getRow(index + 2);
    keys.forEach((key, column) => {
      const cell = excelRow.getCell(column + 1);
      cell.numFmt = "@";
      cell.value = row[key] ?? "";
    });
    excelRow.commit();
  });
}

function zip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    const localHeader = Buffer.concat([local, name, entry.data]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt32LE(offset, 42);
    locals.push(localHeader);
    centrals.push(Buffer.concat([central, name]));
    offset += localHeader.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, eocd]);
}
