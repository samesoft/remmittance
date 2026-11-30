import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

const localServiceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const listed = spawnSync("git", ["ls-files", "-z"], { encoding: "buffer" });
if (listed.status !== 0) {
  console.error("git ls-files failed");
  process.exit(1);
}

const files = listed.stdout.toString("utf8").split("\0").filter((file) => file.length > 0);
const passwordUrl = /postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@[^\s'")]+/gi;
const localCiUrl = /postgres(?:ql)?:\/\/postgres:postgres@(?:localhost|127\.0\.0\.1)(?::\d+)?\//i;
const serviceRole = /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const awsKey = /AKIA[0-9A-Z]{16}/;
const findings = [];

for (const file of files) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) {
    continue;
  }
  for (const match of text.matchAll(passwordUrl)) {
    if (match[0].includes("${")) {
      continue;
    }
    if (!localCiUrl.test(match[0])) {
      findings.push(`${file}: database URL with a password`);
    }
  }
  if (awsKey.test(text)) {
    findings.push(`${file}: AWS access key id`);
  }
  for (const match of text.matchAll(serviceRole)) {
    const token = match[0];
    const payload = token.split(".")[1] ?? "";
    let decoded = "";
    try {
      decoded = Buffer.from(payload, "base64url").toString("utf8");
    } catch {
      decoded = "";
    }
    if (decoded.includes("service_role") && token !== localServiceKey) {
      findings.push(`${file}: service-role JWT`);
    }
  }
}

if (findings.length > 0) {
  console.error(findings.join("\n"));
  process.exit(1);
}

console.log(`secret scan checked ${files.length} tracked files`);
