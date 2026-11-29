import assert from "node:assert/strict";
import test from "node:test";
import { readEnv } from "./env";

test("readEnv applies the local API defaults", () => {
  const env = readEnv({
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  });
  assert.equal(env.API_HOST, "127.0.0.1");
  assert.equal(env.API_PORT, 3001);
});

test("readEnv names the invalid field and does not echo the database url", () => {
  const secret = "super-secret-password";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL: `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
        API_PORT: "0",
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("API_PORT"), true);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes("postgresql://"), false);
      return true;
    },
  );
});
