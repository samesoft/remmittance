import assert from "node:assert/strict";
import test from "node:test";
import { readEnv } from "./env";

test("readEnv applies the local API defaults", () => {
  const env = readEnv({
    DATABASE_URL_RUNTIME: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    SUPABASE_JWT_SECRET: "local-jwt-secret",
  });
  assert.equal(env.API_HOST, "127.0.0.1");
  assert.equal(env.API_PORT, 3001);
  assert.equal(env.CUSTOMER_VERIFIER, "off");
  assert.equal(env.DOCUMENT_SCANNER, "off");
  assert.equal(env.PAYOUT_PROVIDER, "off");
  assert.equal(env.documentExtraction, "fake");
});

test("readEnv requires an OpenAI key when document reading uses OpenAI", () => {
  const secret = "sk-live-secret";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL_RUNTIME: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
        SUPABASE_JWT_SECRET: "local-jwt-secret",
        DOCUMENT_EXTRACTION: "openai",
        OPENAI_API_KEY: "replace-with-openai-api-key",
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("OPENAI_API_KEY"), true);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes("replace-with-openai-api-key"), false);
      return true;
    },
  );
  const env = readEnv({
    DATABASE_URL_RUNTIME: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    SUPABASE_JWT_SECRET: "local-jwt-secret",
    DOCUMENT_EXTRACTION: "openai",
    OPENAI_API_KEY: secret,
  });
  assert.equal(env.documentExtraction, "openai");
  assert.equal(env.OPENAI_API_KEY, secret);
});

test("readEnv uses Tesseract for document reading in production", () => {
  const env = readEnv({
    DATABASE_URL_RUNTIME: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    SUPABASE_JWT_SECRET: "local-jwt-secret",
    NODE_ENV: "production",
    PAYOUT_CALLBACK_SECRET: "callback-secret",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  });
  assert.equal(env.documentExtraction, "tesseract");
});

test("readEnv rejects the fake customer verifier in production", () => {
  const secret = "super-secret-password";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL_RUNTIME: `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
        SUPABASE_JWT_SECRET: secret,
        NODE_ENV: "production",
        CUSTOMER_VERIFIER: "fake",
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("CUSTOMER_VERIFIER"), true);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes("postgresql://"), false);
      return true;
    },
  );
});

test("readEnv rejects a fake document scanner and placeholder storage in production", () => {
  const secret = "super-secret-password";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL_RUNTIME: `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
        SUPABASE_JWT_SECRET: secret,
        NODE_ENV: "production",
        DOCUMENT_SCANNER: "fake",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "replace-with-local-service-role-key",
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("DOCUMENT_SCANNER"), true);
      assert.equal(error.message.includes("SUPABASE_SERVICE_ROLE_KEY"), true);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes("postgresql://"), false);
      assert.equal(error.message.includes("replace-with-local-service-role-key"), false);
      return true;
    },
  );
});

test("readEnv rejects a fake payout provider in production", () => {
  const secret = "super-secret-password";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL_RUNTIME: `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
        SUPABASE_JWT_SECRET: "local-jwt-secret",
        NODE_ENV: "production",
        PAYOUT_PROVIDER: "fake",
        PAYOUT_CALLBACK_SECRET: secret,
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("PAYOUT_PROVIDER"), true);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes("postgresql://"), false);
      return true;
    },
  );
});

test("readEnv names the invalid field and does not echo the database url", () => {
  const secret = "super-secret-password";
  assert.throws(
    () =>
      readEnv({
        DATABASE_URL_RUNTIME: `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`,
        SUPABASE_JWT_SECRET: "local-jwt-secret",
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
