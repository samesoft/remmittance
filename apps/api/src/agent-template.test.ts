import assert from "node:assert/strict";
import test from "node:test";
import { agentTemplateDefinition } from "@remit/contracts";
import type { Principal } from "@remit/db";
import ExcelJS from "exceljs";
import { buildApp } from "./server";
import type { Authenticated } from "./authenticate";

const membershipId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function principal(role: Principal["memberships"][number]["role"] | "PLATFORM_ADMIN"): Principal {
  return {
    appUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    authUserId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    platformRoles: role === "PLATFORM_ADMIN" ? ["PLATFORM_ADMIN"] : [],
    memberships: role === "PLATFORM_ADMIN" ? [] : [{
      id: membershipId,
      mainAgentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      subAgentId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      businessName: "Northwind Exchange Limited",
      branchName: "Harbor Desk",
      role,
    }],
  };
}

function appFor(caller: Principal | "unauthorized") {
  return buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => caller === "unauthorized"
      ? { status: "unauthorized" }
      : { status: "active", principal: caller },
  });
}

async function workbook(responseBody: Buffer): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(responseBody as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  return book;
}

test("authorized roles download their own blank templates", async () => {
  const platform = appFor(principal("PLATFORM_ADMIN"));
  const mainAdmin = appFor(principal("MAIN_ADMIN"));
  try {
    const main = await platform.inject({ method: "GET", url: "/platform/agent-templates/main-agents", headers: { authorization: "Bearer token" } });
    assert.equal(main.statusCode, 200);
    assert.match(main.headers["content-disposition"] ?? "", /same-soft-main-agents-v1\.xlsx/);
    const mainBook = await workbook(main.rawPayload);
    assert.equal(mainBook.getWorksheet("Template")?.getCell("B1").value, "main-agent");
    assert.equal(mainBook.getWorksheet("Template")?.getCell("B2").value, 1);
    assert.equal(mainBook.getWorksheet("Agents")?.getCell("A2").value, null);
    assert.equal(String(mainBook.getWorksheet("Agents")?.getCell("A1").value), agentTemplateDefinition("main-agent").agentColumns[0]?.header);

    const sub = await mainAdmin.inject({
      method: "GET",
      url: "/agent/sub-agents/template",
      headers: { authorization: "Bearer token", "x-membership-id": membershipId },
    });
    assert.equal(sub.statusCode, 200);
    assert.match(sub.headers["content-disposition"] ?? "", /same-soft-sub-agents-v1\.xlsx/);
    const subBook = await workbook(sub.rawPayload);
    const examples = subBook.getWorksheet("Examples");
    const branchCode = examples?.getCell("A4").value;
    assert.equal(branchCode, "0012");
    assert.equal(typeof branchCode, "string");
    assert.equal(examples?.getCell("A4").numFmt, "@");
    const agents = subBook.getWorksheet("Agents");
    assert.equal(agents?.getColumn(1).numFmt, "@");
    assert.equal(JSON.stringify(agents?.getSheetValues()).includes("0012"), false);
    assert.equal(JSON.stringify(agents?.getSheetValues()).includes("Northwind"), false);
    assert.equal(subBook.getWorksheet("Examples")?.getCell("A1").value, "Examples only. This sheet is never imported.");
  } finally {
    await platform.close();
    await mainAdmin.close();
  }
});

test("a main-agent administrator cannot download the platform template", async () => {
  const mainAdmin = appFor(principal("MAIN_ADMIN"));
  const branchAdmin = appFor(principal("BRANCH_ADMIN"));
  const anonymous = appFor("unauthorized");
  try {
    const denied = await mainAdmin.inject({
      method: "GET",
      url: "/platform/agent-templates/main-agents",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(denied.statusCode, 403);
    const branch = await branchAdmin.inject({
      method: "GET",
      url: "/agent/sub-agents/template",
      headers: { authorization: "Bearer token", "x-membership-id": membershipId },
    });
    assert.equal(branch.statusCode, 403);
    const missing = await anonymous.inject({ method: "GET", url: "/platform/agent-templates/main-agents" });
    assert.equal(missing.statusCode, 401);
  } finally {
    await mainAdmin.close();
    await branchAdmin.close();
    await anonymous.close();
  }
});
