#!/usr/bin/env bash
# Full app deploy runner for remittance on Ubuntu.
# Installs/verifies Node, pnpm, and PM2 if needed, then:
#   pnpm install → build → migrate → PM2 start/reload → local health checks.
# Nginx is NOT configured here. See docs/deploy.md.
#
# Run as the deploy user (not root) from any directory:
#   bash deploy/server-setup.sh
#
# Fill env files first:
#   apps/api/.env
#   apps/web/.env.production
#   packages/db/.env

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT}"

WEB_PORT=4065
API_PORT=5065
ECOSYSTEM="${ROOT}/deploy/ecosystem.config.cjs"

if [[ "${EUID}" -eq 0 ]]; then
  echo "Do not run this script as root. Use a deploy user with sudo for package installs." >&2
  echo "  bash deploy/server-setup.sh" >&2
  exit 1
fi

run_sudo() {
  if command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    echo "sudo is required to install missing system packages." >&2
    exit 1
  fi
}

node_ok() {
  command -v node >/dev/null 2>&1 && node -e '
    const [maj, min] = process.versions.node.split(".").map(Number);
    if (maj < 22 || (maj === 22 && min < 19)) process.exit(1);
  '
}

ensure_node() {
  if node_ok; then
    echo "Node OK: $(node -v)"
    return
  fi
  echo "Installing Node.js 22.x via NodeSource..."
  run_sudo apt-get update
  run_sudo apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | run_sudo bash -
  run_sudo apt-get install -y nodejs
  if ! node_ok; then
    echo "Node.js >= 22.19 is required after install. Found: $(node -v 2>/dev/null || echo missing)" >&2
    exit 1
  fi
  echo "Node OK: $(node -v)"
}

ensure_pnpm() {
  if ! command -v corepack >/dev/null 2>&1; then
    echo "corepack not found; reinstall Node 22+." >&2
    exit 1
  fi
  # corepack enable may need root on some hosts
  if ! corepack enable 2>/dev/null; then
    run_sudo corepack enable
  fi
  corepack prepare pnpm@10.34.9 --activate
  echo "pnpm OK: $(pnpm -v)"
}

ensure_pm2() {
  if command -v pm2 >/dev/null 2>&1; then
    echo "PM2 OK: $(pm2 -v)"
    return
  fi
  echo "Installing PM2 globally..."
  if npm install -g pm2 2>/dev/null; then
    :
  else
    run_sudo npm install -g pm2
  fi
  if ! command -v pm2 >/dev/null 2>&1; then
    echo "pm2 not on PATH after install." >&2
    exit 1
  fi
  echo "PM2 OK: $(pm2 -v)"
}

require_env_files() {
  local missing=0
  local web_env=""

  if [[ ! -f "${ROOT}/apps/api/.env" ]]; then
    echo "Missing apps/api/.env" >&2
    missing=1
  fi
  if [[ ! -f "${ROOT}/packages/db/.env" ]]; then
    echo "Missing packages/db/.env" >&2
    missing=1
  fi

  if [[ -f "${ROOT}/apps/web/.env.production" ]]; then
    web_env="apps/web/.env.production"
  elif [[ -f "${ROOT}/apps/web/.env" ]]; then
    # Accept apps/web/.env and mirror it for Next production builds.
    cp "${ROOT}/apps/web/.env" "${ROOT}/apps/web/.env.production"
    web_env="apps/web/.env.production"
    echo "Using apps/web/.env → copied to apps/web/.env.production for next build."
  else
    echo "Missing apps/web/.env.production (or apps/web/.env)" >&2
    missing=1
  fi

  if [[ "${missing}" -eq 1 ]]; then
    echo >&2
    echo "Create and fill production env files first:" >&2
    echo "  cp deploy/env/api.env.example apps/api/.env" >&2
    echo "  cp deploy/env/web.env.example apps/web/.env.production" >&2
    echo "  cp deploy/env/db.env.example packages/db/.env" >&2
    echo "  chmod 600 apps/api/.env packages/db/.env" >&2
    echo "Replace every replace-with-* value, then re-run this script." >&2
    exit 1
  fi

  # Ignore comment lines; only flag real assignment values.
  if grep -n -E '^[[:space:]]*[^#[:space:]].*replace-with' -- \
    apps/api/.env \
    "${web_env}" \
    packages/db/.env >/dev/null 2>&1; then
    echo "Env files still contain replace-with-* placeholders." >&2
    echo "NODE_ENV=production refuses those values. Fill real secrets, then re-run." >&2
    grep -n -E '^[[:space:]]*[^#[:space:]].*replace-with' -- \
      apps/api/.env \
      "${web_env}" \
      packages/db/.env >&2 || true
    exit 1
  fi
  echo "Env files present and free of replace-with placeholders."
}

wait_http() {
  local url="$1"
  local name="$2"
  local attempts=30
  local i
  for ((i = 1; i <= attempts; i++)); do
    if curl -sf --max-time 2 "${url}" >/dev/null 2>&1; then
      echo "${name} OK: ${url}"
      return 0
    fi
    sleep 1
  done
  echo "${name} failed after ${attempts}s: ${url}" >&2
  echo "Check: pm2 logs" >&2
  return 1
}

echo "==> Remittance deploy (${ROOT})"
echo "==> Checking env files"
require_env_files

echo "==> Ensuring toolchain"
ensure_node
ensure_pnpm
ensure_pm2

echo "==> Creating log directory"
mkdir -p "${ROOT}/deploy/logs"

echo "==> pnpm install --frozen-lockfile"
pnpm install --frozen-lockfile

echo "==> pnpm build"
pnpm build

echo "==> pnpm deploy:migrate"
pnpm deploy:migrate

echo "==> PM2"
if pm2 describe remit-api >/dev/null 2>&1 || pm2 describe remit-web >/dev/null 2>&1; then
  pm2 reload "${ECOSYSTEM}" --update-env
else
  pm2 start "${ECOSYSTEM}"
fi
pm2 save

echo
echo "To start PM2 on boot (run once; paste the sudo command it prints):"
echo "  pm2 startup"
echo

echo "==> Local health checks"
wait_http "http://127.0.0.1:${API_PORT}/health/live" "API /health/live"

web_ok=0
for ((i = 1; i <= 30; i++)); do
  code="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${WEB_PORT}/" 2>/dev/null || echo 000)"
  if [[ "${code}" != "000" ]]; then
    echo "Web OK: http://127.0.0.1:${WEB_PORT}/ (HTTP ${code})"
    web_ok=1
    break
  fi
  sleep 1
done
if [[ "${web_ok}" -ne 1 ]]; then
  echo "Web failed: http://127.0.0.1:${WEB_PORT}/" >&2
  echo "Check: pm2 logs remit-web" >&2
  exit 1
fi

echo
echo "App deploy finished."
echo "  API upstream: 127.0.0.1:${API_PORT}"
echo "  Web upstream: 127.0.0.1:${WEB_PORT}"
echo
echo "Nginx is manual. Install site configs from deploy/nginx/ when ready:"
echo "  See docs/deploy.md (Nginx section)."
echo "  Public hosts: https://remit.samesoftware.app and https://remit-api.samesoftware.app"
echo
pm2 status
