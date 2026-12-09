import assert from "node:assert/strict";
import test from "node:test";
import { presentRows, presentScript } from "./database-tables";

const browserSessionPreview = {
  name: "customer_intake_browser_sessions",
  rowCount: 7,
  limit: 20,
  columns: [
    { name: "id", dataType: "uuid", primaryKey: true },
    { name: "expires_at", dataType: "timestamp", primaryKey: false },
    { name: "revoked_at", dataType: "timestamp", primaryKey: false },
  ],
  rows: [
    { id: "session-1", expires_at: "2026-12-08 21:41:15", revoked_at: null },
  ],
  hiddenColumns: ["token_sha256"],
};

test("a browser session preview keeps visible columns and hides the token", () => {
  const preview = presentRows(browserSessionPreview, "customer_intake_browser_sessions");
  assert.ok(preview);
  assert.deepEqual(preview.columns.map((column) => column.name), ["id", "expires_at", "revoked_at"]);
  assert.deepEqual(preview.hiddenColumns, ["token_sha256"]);
  assert.equal(preview.rows[0]?.revoked_at, null);
});

test("an older preview that lists column names still loads", () => {
  const preview = presentRows({
    name: "customer_documents",
    rowCount: "2",
    limit: 20,
    columns: ["id", "document_type"],
    rows: [{ id: "doc-1", document_type: "PASSPORT" }],
    hiddenColumns: [],
  }, "customer_documents");
  assert.ok(preview);
  assert.equal(preview.rowCount, 2);
  assert.deepEqual(preview.columns, [
    { name: "id", dataType: "text", primaryKey: false },
    { name: "document_type", dataType: "text", primaryKey: false },
  ]);
});

test("a create table script keeps the selected table definition", () => {
  const script = presentScript({
    name: "countries",
    script: "CREATE TABLE app.countries (\n    code character(3) NOT NULL,\n    CONSTRAINT countries_pkey PRIMARY KEY (code)\n);",
  }, "countries");
  assert.ok(script);
  assert.equal(script.name, "countries");
  assert.match(script.script, /^CREATE TABLE app\.countries \(/);
});

test("a create table script for another table is rejected", () => {
  const script = presentScript({
    name: "cities",
    script: "CREATE TABLE app.cities (\n    id uuid NOT NULL\n);",
  }, "countries");
  assert.equal(script, undefined);
});

test("array columns and plain values do not reject the preview", () => {
  const preview = presentRows({
    name: "compliance_cases",
    rowCount: 1,
    limit: 20,
    columns: [{ name: "triggers", dataType: "_text", primaryKey: false }],
    rows: [{ triggers: ["SEND"] }],
    hiddenColumns: [],
  }, "compliance_cases");
  assert.ok(preview);
  assert.equal(preview.columns[0]?.dataType, "text[]");
  assert.equal(preview.rows[0]?.triggers, "[\"SEND\"]");
});
