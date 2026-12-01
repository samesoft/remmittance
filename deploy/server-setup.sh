#!/usr/bin/env bash
# Optional Ubuntu helper: Node 22, Corepack/pnpm, Nginx, PM2, deploy log dir.
# Does not issue TLS certificates. The wildcard cert for *.samesoftware.app is assumed present.
# Run as root or with sudo from any directory:
#   sudo bash deploy/server-setup.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy/server-setup.sh" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y ca-certificates curl gnupg nginx

if ! command -v node >/dev/null 2>&1 || ! node -e 'const [maj,min]=process.versions.node.split(".").map(Number); if (maj<22 || (maj===22 && min<19)) process.exit(1)'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

corepack enable
corepack prepare pnpm@10.34.9 --activate

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "${SCRIPT_DIR}/logs"
chmod 755 "${SCRIPT_DIR}/logs"

echo "Installed or verified: node $(node -v), pnpm $(pnpm -v), nginx, pm2."
echo "Next: clone the app, fill deploy/env examples into apps/api/.env, apps/web/.env.production, packages/db/.env."
echo "See docs/deploy.md. Do not run certbot for this app; reuse the existing wildcard certificate."
