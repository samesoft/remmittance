import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { transactionTableNames } from "@remit/contracts";

test("the reset function clears the same transaction tables the screen lists", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../prisma/migrations/20261209020000_reset_transaction_tables/migration.sql"),
    "utf8",
  );
  const start = sql.indexOf("SELECT ARRAY[");
  const end = sql.indexOf("]::text[]");
  assert.ok(start >= 0 && end > start);
  const sqlNames = [...sql.slice(start, end).matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]);
  assert.deepEqual(sqlNames, [...transactionTableNames]);
  assert.equal(sql.includes("country_catalog"), false);
  assert.equal(sql.includes("city_catalog"), false);
  assert.equal(sql.includes("TRUNCATE TABLE %s RESTART IDENTITY"), true);
  assert.equal(sql.includes("CASCADE"), false);
});
