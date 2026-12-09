/**
 * PM2 process file for remittance web + API on one Ubuntu host.
 * Run from the repository root:
 *   pm2 start deploy/ecosystem.config.cjs
 *
 * Loads apps/api/.env and apps/web/.env.production (or .env) into each app's
 * env. After editing those files, re-parse with:
 *   pm2 reload deploy/ecosystem.config.cjs --update-env
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const logs = path.join(__dirname, "logs");

/**
 * Parse a dotenv-style file into a plain object. Missing files yield {}.
 * Skips blank lines and # comments. Strips optional single/double quotes.
 */
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  const env = {};
  const text = fs.readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function webEnvPath() {
  const production = path.join(root, "apps/web/.env.production");
  if (fs.existsSync(production)) {
    return production;
  }
  return path.join(root, "apps/web/.env");
}

module.exports = {
  apps: [
    {
      name: "remit-api",
      cwd: root,
      script: "pnpm",
      args: "--filter @remit/api start",
      interpreter: "none",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_restarts: 20,
      min_uptime: "5s",
      env: {
        ...loadEnvFile(path.join(root, "apps/api/.env")),
        NODE_ENV: "production",
      },
      out_file: path.join(logs, "remit-api.out.log"),
      error_file: path.join(logs, "remit-api.err.log"),
      merge_logs: true,
      time: true,
    },
    {
      name: "remit-web",
      cwd: root,
      script: "pnpm",
      args: "--filter @remit/web start",
      interpreter: "none",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_restarts: 20,
      min_uptime: "5s",
      env: {
        ...loadEnvFile(webEnvPath()),
        NODE_ENV: "production",
      },
      out_file: path.join(logs, "remit-web.out.log"),
      error_file: path.join(logs, "remit-web.err.log"),
      merge_logs: true,
      time: true,
    },
  ],
};
