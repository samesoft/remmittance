import { spawn } from "node:child_process";
import process from "node:process";

if (!process.env.SCHEMA_TEST_DATABASE_URL) {
  console.error("SCHEMA_TEST_DATABASE_URL is required. Security tests must not skip.");
  process.exit(1);
}

const steps = [
  ["node", ["scripts/scan-secrets.mjs"]],
  ["pnpm", ["audit", "--audit-level", "high"]],
  ["pnpm", ["--dir", "apps/api", "exec", "tsx", "--test", "--test-concurrency=1", "src/security/security.integration.test.ts"]],
  ["pnpm", ["--dir", "apps/api", "exec", "tsx", "--test", "--test-concurrency=1", "src/security/storage-permissions.test.ts"]],
  ["pnpm", ["--dir", "apps/api", "exec", "playwright", "test", "e2e/security-browser.spec.ts"], { DOCUMENT_SCANNER: "fake" }],
];

const results = [];
for (const [command, args, extra] of steps) {
  const result = await run(command, args, extra ?? {});
  const skipped = skippedCount(result.output);
  results.push({ command: [command, ...args].join(" "), code: result.code, skipped });
  if (skipped > 0) {
    console.error(`${command} skipped ${skipped} mandatory test(s)`);
  }
}

for (const result of results) {
  const state = result.code === 0 && result.skipped === 0 ? "passed" : "failed";
  console.log(`${state}: ${result.command} (exit ${result.code}, skipped ${result.skipped})`);
}

const failed = results.some((result) => result.code !== 0 || result.skipped > 0);
process.exit(failed ? 1 : 0);

function skippedCount(output) {
  let count = 0;
  for (const match of output.matchAll(/# skipped (\d+)/g)) {
    count += Number(match[1]);
  }
  for (const match of output.matchAll(/(\d+) skipped/g)) {
    count += Number(match[1]);
  }
  return count;
}

function run(command, args, extra) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...extra },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
      process.stderr.write(chunk);
    });
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}
