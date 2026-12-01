import assert from "node:assert/strict";
import test from "node:test";
import { agentSetupRegistrationSchema } from "./agent-setup";
import {
  agentTemplateColumns,
  agentTemplateDefinition,
  authorizeAgentTemplateDownload,
  countryReferenceRows,
  registrationTypePattern,
} from "./agent-templates";

const mainAdmin = {
  platformRoles: [] as string[],
  memberships: [{ id: "membership-main", role: "MAIN_ADMIN" }],
};

test("main-agent and sub-agent templates share one column definition", () => {
  const main = agentTemplateDefinition("main-agent");
  const sub = agentTemplateDefinition("sub-agent");
  assert.equal(main.fileName, "same-soft-main-agents-v1.xlsx");
  assert.equal(sub.fileName, "same-soft-sub-agents-v1.xlsx");
  assert.equal(main.version, 1);
  assert.equal(sub.templateType, "sub-agent");
  assert.deepEqual(main.importSheets, ["Agents", "Registrations"]);
  assert.equal(main.ignoredSheets.includes("Examples"), true);
  assert.equal(agentTemplateColumns("main-agent").some((column) => column.header === "Operating country"), false);
  assert.equal(agentTemplateColumns("sub-agent").some((column) => /main agent/i.test(column.header) && column.sheet === "Agents"), false);
  const joined = agentTemplateColumns("main-agent").map((column) => `${column.header} ${column.note}`).join(" ").toLowerCase();
  assert.equal(joined.includes("password"), false);
  assert.equal(joined.includes("balance"), false);
  assert.equal(joined.includes("credit"), false);
  assert.equal(joined.includes("http"), false);
});

test("registration types stay country-specific codes", () => {
  assert.equal(registrationTypePattern.test("BUSINESS_REGISTRATION"), true);
  assert.equal(registrationTypePattern.test("1"), false);
  assert.equal(agentSetupRegistrationSchema.safeParse({
    registrationType: "BUSINESS_REGISTRATION",
    issuingAuthority: "Fictional Registrar",
    identifier: "0012",
  }).success, true);
  const registrations = agentTemplateDefinition("main-agent").registrationColumns;
  assert.equal(registrations.some((column) => column.key === "registrationType"), true);
  assert.equal(agentTemplateDefinition("main-agent").agentColumns.some((column) => column.key === "registrationNumber"), false);
});

test("a main-agent administrator cannot download the platform template", () => {
  assert.equal(authorizeAgentTemplateDownload("main-agent", mainAdmin), "forbidden");
  assert.equal(authorizeAgentTemplateDownload("main-agent", { platformRoles: ["PLATFORM_ADMIN"], memberships: [] }), "ok");
  assert.equal(authorizeAgentTemplateDownload("sub-agent", mainAdmin, "membership-main"), "ok");
  assert.equal(authorizeAgentTemplateDownload("sub-agent", mainAdmin, "other"), "forbidden");
  assert.equal(authorizeAgentTemplateDownload("sub-agent", {
    platformRoles: ["PLATFORM_ADMIN"],
    memberships: [{ id: "membership-branch", role: "BRANCH_ADMIN" }],
  }, "membership-branch"), "forbidden");
});

test("country codes are ISO names, not the code itself", () => {
  const countries = countryReferenceRows();
  assert.equal(countries.length > 200, true);
  assert.equal(countries.some((country) => country.code === "KE" && country.name !== "KE"), true);
});
