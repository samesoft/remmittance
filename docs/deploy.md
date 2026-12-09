# Production deploy (PM2 + Nginx)

Staging-shaped host deploy for one Ubuntu VPS. This is not a live-money go-live. Keep provider doubles off. See `docs/go-live-checklist.md`.

## Hostnames

One public host. Nginx routes by path in `deploy/nginx/remit.conf` only.

| Role | URL | Upstream |
| --- | --- | --- |
| Web | `https://remit.samesoftware.app/` | `127.0.0.1:4065` |
| API | `https://remit.samesoftware.app/api/...` | `127.0.0.1:5065` (`/api` stripped) |

TLS uses the existing Let’s Encrypt wildcard for `*.samesoftware.app`. Do not run Certbot issuance as part of this deploy.

Default cert paths in the Nginx template:

```text
/etc/letsencrypt/live/samesoftware.app/fullchain.pem
/etc/letsencrypt/live/samesoftware.app/privkey.pem
```

If the live directory name on the server differs, edit only those two lines in `deploy/nginx/remit.conf`.

## Prerequisites

- Ubuntu VPS (Nginx installed and managed separately)
- Deploy user with passwordless or interactive `sudo` for missing Node/pnpm/PM2 packages only
- DNS A/AAAA for `remit.samesoftware.app` pointing at the VPS
- Hosted Supabase project (Postgres, Auth JWT secret, Storage). Do not run `pnpm exec supabase start` on this host
- Wildcard certificate already installed and readable by Nginx

Do **not** run `deploy/server-setup.sh` as root. Run it as the app user (`samesoft` on srv1200235).

Production app path used by CI/CD: `/home/samesoft/apps/remmittance`. If that path changes, update the path in `.github/workflows/ci-cd.yml`.

## First deploy

Clone to `/home/samesoft/apps/remmittance` (or another stable path, then update the path in `.github/workflows/ci-cd.yml`).

### 1. Environment files

Copy the production examples and fill real secrets. Never commit the filled files.

```bash
cd /home/samesoft/apps/remmittance
cp deploy/env/api.env.example apps/api/.env
cp deploy/env/web.env.example apps/web/.env.production
cp deploy/env/db.env.example packages/db/.env
chmod 600 apps/api/.env packages/db/.env
```

`apps/web/.env` is also accepted; the deploy script copies it to `apps/web/.env.production` for `next build`.

Required production values:

- `WEB_ORIGIN=https://remit.samesoftware.app` (exact origin, no trailing slash)
- `NEXT_PUBLIC_API_URL=https://remit.samesoftware.app/api`
- `API_PORT=5065`
- Real `DATABASE_URL` / `DATABASE_URL_RUNTIME` (direct Postgres URL, not the pooler for migrations)
- Real `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and web anon key
- Real `PAYOUT_CALLBACK_SECRET` (must not start with `replace-with`)
- `CUSTOMER_VERIFIER=off`, `DOCUMENT_SCANNER=off`, `PAYOUT_PROVIDER=off`, `DOCUMENT_EXTRACTION=tesseract` or `openai`, `WHATSAPP_PROVIDER=off`
- `OPENAI_API_KEY` in `apps/api/.env` when `DOCUMENT_EXTRACTION=openai`. The key stays on the server.

`NODE_ENV=production` refuses `fake` providers and `replace-with-*` placeholders. The deploy script exits if placeholders remain.

`deploy/ecosystem.config.cjs` loads `apps/api/.env` into the `remit-api` PM2 env (and `apps/web/.env.production` or `apps/web/.env` into `remit-web`). After you edit those files on the server, re-parse them into PM2:

```bash
pm2 reload deploy/ecosystem.config.cjs --update-env
```

A plain `pm2 restart remit-api` does not re-read `.env` into PM2’s env map.

### 2. App deploy script

After env files are filled:

```bash
cd /home/samesoft/apps/remmittance
bash deploy/server-setup.sh
```

That script:

1. Ensures Node.js >= 22.19, pnpm 10.34.9, and PM2 (uses `sudo` only when installing missing tools)
2. Runs `pnpm install --frozen-lockfile`
3. Runs `pnpm build`
4. Runs `pnpm deploy:migrate` (no seed)
5. Starts or reloads PM2 from `deploy/ecosystem.config.cjs`
6. Saves the PM2 process list and checks `http://127.0.0.1:5065/health/live` and `http://127.0.0.1:4065`

Then run once (paste the sudo line it prints) so PM2 survives reboot:

```bash
pm2 startup
```

Do not run `pnpm db:seed` against production unless you intentionally want the fictional two-tenant seed.

### 3. Nginx (manual)

Nginx is not touched by `server-setup.sh`. Install the single site yourself:

```bash
sudo cp deploy/nginx/snippets/websocket-map.conf /etc/nginx/conf.d/remit-websocket-map.conf
sudo cp deploy/nginx/snippets/proxy-params.conf /etc/nginx/snippets/remit-proxy-params.conf
sudo cp deploy/nginx/remit.conf /etc/nginx/sites-available/remit.samesoftware.app
sudo ln -sf /etc/nginx/sites-available/remit.samesoftware.app /etc/nginx/sites-enabled/
# Remove any old separate API site if it was enabled earlier:
sudo rm -f /etc/nginx/sites-enabled/remit-api.samesoftware.app
sudo nginx -t
sudo systemctl reload nginx
```

Firewall: allow 80 and 443 only for public traffic. The Node processes listen on localhost (`4065` / `5065`).

### 4. Verify public URLs

```bash
curl -i https://remit.samesoftware.app/api/health/live
curl -i https://remit.samesoftware.app/api/health/ready
```

Open `https://remit.samesoftware.app`. The browser should call `/api/me` on the same host. Liveness is process-up. Readiness is `200` only when Postgres answers `SELECT 1`.

## Redeploy

Pull, then re-run the same script (it reloads PM2 when apps already exist):

```bash
cd /home/samesoft/apps/remmittance
git pull
bash deploy/server-setup.sh
```

Or push to `master` and let GitHub Actions CD run after CI (see below).

Rebuild is included; run it whenever `NEXT_PUBLIC_*` values change.

## Rollback

1. Check out the previous known-good commit.
2. `bash deploy/server-setup.sh`

Database rollback is a restore, not a migrate reverse. Follow `docs/backup-restore.md`.

## GitHub Actions CI/CD

[`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml) is one workflow, the same shape as EMS.

- Pull requests, pushes to `master`, and manual `workflow_dispatch` start it.
- Job `ci` runs on a GitHub-hosted runner: `pnpm install --frozen-lockfile` and `pnpm build`. It does not run lint, typecheck, tests, or security scans. Those scripts still exist in the repo (`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:security`) and can be run by hand.
- Job `deploy` needs `ci`. It runs only for a push to `master` or a manual dispatch, on the self-hosted runner (`self-hosted`, `linux`).
- On the server it runs `git fetch origin master`, `git reset --hard origin/master`, then `bash deploy/server-setup.sh`.

Secrets are **not** injected from GitHub Secrets. The server `.env` files must already be filled. Nginx is not changed by CD. `server-setup.sh` checks `http://127.0.0.1:5065/health/live` and `http://127.0.0.1:4065`.

### One-time: install the self-hosted runner

On GitHub: **Settings → Actions → Runners → New self-hosted runner** (Linux x64). Copy the download and `./config.sh` commands GitHub shows.

On `srv1200235` as `samesoft`:

```bash
mkdir -p /home/samesoft/actions-runner && cd /home/samesoft/actions-runner
# paste GitHub's curl + tar commands here, then:
./config.sh --url https://github.com/samesoft/remmittance
# complete the interactive token prompt from the GitHub UI
sudo ./svc.sh install
sudo ./svc.sh start
```

Confirm:

- Runner appears **Idle** in the repo’s Actions → Runners list with labels `self-hosted` and `linux`.
- `samesoft` can `git fetch` in `/home/samesoft/apps/remmittance` (SSH deploy key or equivalent).
- Env files under that path are already present; the runner can read them and write `node_modules` / PM2 state.
- Do **not** use this runner for untrusted fork PR jobs. It can read production `.env`. Only a `master` push or a manual dispatch deploys, and only after the `ci` job passes.

### After the runner is online

Push to `master`. Watch **Actions → CI/CD**. Deploy starts after `ci` succeeds.

## Layout

| Path | Purpose |
| --- | --- |
| `.github/workflows/ci-cd.yml` | GitHub-hosted CI plus self-hosted deploy on srv1200235 |
| `deploy/ecosystem.config.cjs` | PM2 apps `remit-web` and `remit-api` |
| `deploy/nginx/` | Site templates and proxy snippets (manual install) |
| `deploy/env/` | Production env examples |
| `deploy/server-setup.sh` | Full app deploy: toolchain, install, build, migrate, PM2 |
| `deploy/logs/` | PM2 log directory |

## Scripts

| Command | What it runs |
| --- | --- |
| `bash deploy/server-setup.sh` | Install deps, build, migrate, PM2 start/reload, local health |
| `pnpm build` | `next build` for `@remit/web` |
| `pnpm start:web` | Next on `127.0.0.1:4065` |
| `pnpm start:api` | API via `tsx` |
| `pnpm deploy:migrate` | Prisma generate + migrate deploy |
