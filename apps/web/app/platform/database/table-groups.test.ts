import assert from "node:assert/strict";
import test from "node:test";
import { tableGroups, tableInGroup } from "./table-groups";

test("database tabs separate empty tables from tables that have rows", () => {
  assert.deepEqual(tableGroups.map((group) => group.label), ["Non-empty tables", "Empty tables", "All tables"]);
  assert.equal(tableInGroup(3, "filled"), true);
  assert.equal(tableInGroup(0, "filled"), false);
  assert.equal(tableInGroup(0, "empty"), true);
  assert.equal(tableInGroup(3, "empty"), false);
  assert.equal(tableInGroup(0, "all"), true);
  assert.equal(tableInGroup(3, "all"), true);
});
