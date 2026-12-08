import assert from "node:assert/strict";
import test from "node:test";
import { tableKind, transactionTableNames } from "./table-kinds";

test("journal rows are transaction tables and catalogs are reference tables", () => {
  assert.equal(tableKind("journal_entries"), "transaction");
  assert.equal(tableKind("journal_lines"), "transaction");
  assert.equal(tableKind("remittances"), "transaction");
  assert.equal(tableKind("country_catalog"), "reference");
  assert.equal(tableKind("city_catalog"), "reference");
  assert.equal(tableKind("currencies"), "reference");
  assert.equal(tableKind("customers"), "reference");
  assert.equal(tableKind("ledger_accounts"), "reference");
  assert.equal(tableKind("funding_facilities"), "reference");
  assert.equal(tableKind("main_agents"), "reference");
  assert.equal(tableKind("app_users"), "reference");
  assert.equal(tableKind("payout_desk_settings"), "reference");
  assert.equal(new Set(transactionTableNames).size, transactionTableNames.length);
});
