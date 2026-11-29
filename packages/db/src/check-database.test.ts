import assert from "node:assert/strict";
import test from "node:test";
import { checkDatabase } from "./check-database";

test("checkDatabase returns true when SELECT 1 succeeds", async () => {
  const ok = await checkDatabase({
    async $queryRaw() {
      return [{ result: 1 }];
    },
  });
  assert.equal(ok, true);
});

test("checkDatabase returns false and does not rethrow a connection error", async () => {
  const secret = "super-secret-password";
  const ok = await checkDatabase({
    async $queryRaw() {
      throw new Error(
        `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
      );
    },
  });
  assert.equal(ok, false);
});
