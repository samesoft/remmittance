import assert from "node:assert/strict";
import test from "node:test";
import { fillGroups, fillTableCount, groupTableCount, tableGroups, tableInFill, tableInGroup } from "./table-groups";

const sample = [
  { name: "journal_entries", rowCount: 2 },
  { name: "journal_lines", rowCount: 0 },
  { name: "country_catalog", rowCount: 6 },
  { name: "city_catalog", rowCount: 0 },
];

test("database tabs separate transaction tables from reference tables", () => {
  assert.deepEqual(tableGroups.map((group) => group.label), ["Transaction", "Reference"]);
  assert.equal(tableInGroup("journal_entries", "transaction"), true);
  assert.equal(tableInGroup("journal_lines", "transaction"), true);
  assert.equal(tableInGroup("country_catalog", "transaction"), false);
  assert.equal(tableInGroup("city_catalog", "reference"), true);
  assert.equal(tableInGroup("country_catalog", "reference"), true);
  assert.equal(tableInGroup("journal_entries", "reference"), false);
  assert.equal(groupTableCount(sample, "transaction"), 2);
  assert.equal(groupTableCount(sample, "reference"), 2);
});

test("non-empty, empty, and all count tables inside the selected kind", () => {
  assert.deepEqual(fillGroups.map((group) => group.label), ["Non-empty", "Empty", "All"]);
  assert.equal(tableInFill(3, "filled"), true);
  assert.equal(tableInFill(0, "filled"), false);
  assert.equal(tableInFill(0, "empty"), true);
  assert.equal(tableInFill(3, "empty"), false);
  assert.equal(tableInFill(0, "all"), true);
  assert.equal(tableInFill(3, "all"), true);
  assert.equal(fillTableCount(sample, "transaction", "filled"), 1);
  assert.equal(fillTableCount(sample, "transaction", "empty"), 1);
  assert.equal(fillTableCount(sample, "transaction", "all"), 2);
  assert.equal(fillTableCount(sample, "reference", "filled"), 1);
  assert.equal(fillTableCount(sample, "reference", "empty"), 1);
  assert.equal(fillTableCount(sample, "reference", "all"), 2);
});
