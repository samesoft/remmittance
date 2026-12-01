import { spawnSync } from "node:child_process";
import process from "node:process";

const steps = [
  ["pnpm", ["--filter", "@remit/db", "exec", "tsx", "--test", "src/check-database.test.ts"]],
  ["pnpm", ["--filter", "@remit/db", "exec", "tsx", "--test", "src/dashboard-capacity.test.ts"]],
  ["pnpm", ["--filter", "@remit/db", "exec", "tsx", "--test", "src/schema-constraints.test.ts"]],
  [
    "pnpm",
    [
      "--filter",
      "@remit/api",
      "exec",
      "tsx",
      "--test",
      "src/env.test.ts",
      "src/server.test.ts",
      "src/authenticate.test.ts",
      "src/documents.test.ts",
    ],
  ],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/authorization.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/customer.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/finance.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/document.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/transfer.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/control.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "tsx", "--test", "src/dashboard.integration.test.ts"]],
  ["pnpm", ["--filter", "@remit/api", "exec", "playwright", "test"]],
];

for (const [command, args] of steps) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
