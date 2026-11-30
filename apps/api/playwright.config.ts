import { defineConfig } from "@playwright/test";

const databaseUrl = process.env.SCHEMA_TEST_DATABASE_URL;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  use: { baseURL: "http://127.0.0.1:3010" },
  webServer: databaseUrl
    ? [
        {
          command: "node --import tsx src/index.ts",
          url: "http://127.0.0.1:3001/health/live",
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            DATABASE_URL_RUNTIME: databaseUrl,
            SUPABASE_JWT_SECRET: process.env.SUPABASE_JWT_SECRET ?? "ci-browser-secret",
            CUSTOMER_VERIFIER: "fake",
            PAYOUT_PROVIDER: "off",
            DOCUMENT_SCANNER: process.env.DOCUMENT_SCANNER ?? "off",
            API_HOST: "127.0.0.1",
            API_PORT: "3001",
            NODE_ENV: "test",
          },
        },
        {
          command: "pnpm exec next dev --port 3010",
          cwd: "../web",
          url: "http://127.0.0.1:3010",
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            NEXT_PUBLIC_API_URL: "http://127.0.0.1:3001",
          },
        },
      ]
    : undefined,
});
