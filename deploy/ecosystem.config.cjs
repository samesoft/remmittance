/**
 * PM2 process file for remittance web + API on one Ubuntu host.
 * Run from the repository root:
 *   pm2 start deploy/ecosystem.config.cjs
 */
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const logs = path.join(__dirname, "logs");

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
        NODE_ENV: "production",
      },
      out_file: path.join(logs, "remit-web.out.log"),
      error_file: path.join(logs, "remit-web.err.log"),
      merge_logs: true,
      time: true,
    },
  ],
};
