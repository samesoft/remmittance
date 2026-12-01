# Production deploy (PM2 + Nginx)

Staging-shaped host deploy for one Ubuntu VPS. This is not a live-money go-live. Keep provider doubles off. See `docs/go-live-checklist.md`.

## Hostnames

| Role | URL | Upstream |
| --- | --- | --- |
| Web | `https://remit.samesoftware.app` | `127.0.0.1:4065` |
| API | `https://remit-api.samesoftware.app` | `127.0.0.1:5065` |

TLS uses the existing Let’s Encrypt wildcard for `*.samesoftware.app`. Do not run Certbot issuance as part of this deploy.

Default cert paths in the Nginx templates:

```text
/etc/letsencrypt/live/samesoftware.app/fullchain.pem
/etc/letsencrypt/live/samesoftware.app/privkey.pem
```

If the live directory name on the server differs, edit only those two lines in `deploy/nginx/remit.conf` and `deploy/nginx/remit-api.conf`.

## Prerequisites

- Ubuntu VPS (Nginx installed and managed separately)
- Deploy user with passwordless or interactive `sudo` for missing Node/pnpm/PM2 packages only
- DNS A/AAAA for `remit.samesoftware.app` and `remit-api.samesoftware.app` pointing at the VPS
- Hosted Supabase project (Postgres, Auth JWT secret, Storage). Do not run `pnpm exec supabase start` on this host
- Wildcard certificate already installed and readable by Nginx

Do **not** run `deploy/server-setup.sh` as root. Run it as the deploy user.

## First deploy

Clone to a stable path, for example `/var/www/remittance`.

### 1. Environment files

Copy the production examples and fill real secrets. Never commit the filled files.

```bash
cd /apps/remmittance
cp deploy/env/api.env.example apps/api/.env
cp deploy/env/web.env.example apps/web/.env.production
cp deploy/env/db.env.example packages/db/.env
chmod 600 apps/api/.env packages/db/.env
```

`apps/web/.env` is also accepted; the deploy script copies it to `apps/web/.env.production` for `next build`.

Required production values:

- `WEB_ORIGIN=https://remit.samesoftware.app`
- `NEXT_PUBLIC_API_URL=https://remit-api.samesoftware.app`
- `API_PORT=5065`
- Real `DATABASE_URL` / `DATABASE_URL_RUNTIME` (direct Postgres URL, not the pooler for migrations)
- Real `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and web anon key
- Real `PAYOUT_CALLBACK_SECRET` (must not start with `replace-with`)
- `CUSTOMER_VERIFIER=off`, `DOCUMENT_SCANNER=off`, `PAYOUT_PROVIDER=off`, `DOCUMENT_EXTRACTION=off`, `WHATSAPP_PROVIDER=off`

`NODE_ENV=production` refuses `fake` providers and `replace-with-*` placeholders. The deploy script exits if placeholders remain.

### 2. App deploy script

After env files are filled:

```bash
cd /var/www/remittance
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

Nginx is not touched by `server-setup.sh`. Install site configs yourself:

```bash
sudo cp deploy/nginx/snippets/websocket-map.conf /etc/nginx/conf.d/remit-websocket-map.conf
sudo cp deploy/nginx/snippets/proxy-params.conf /etc/nginx/snippets/remit-proxy-params.conf
sudo cp deploy/nginx/remit.conf /etc/nginx/sites-available/remit.samesoftware.app
sudo cp deploy/nginx/remit-api.conf /etc/nginx/sites-available/remit-api.samesoftware.app
sudo ln -sf /etc/nginx/sites-available/remit.samesoftware.app /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/remit-api.samesoftware.app /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Firewall: allow 80 and 443 only for public traffic. The Node processes listen on localhost (`4065` / `5065`).

### 4. Verify public URLs

```bash
curl -i https://remit-api.samesoftware.app/health/live
curl -i https://remit-api.samesoftware.app/health/ready
```

Open `https://remit.samesoftware.app`. Liveness is process-up. Readiness is `200` only when Postgres answers `SELECT 1`.

## Redeploy

Pull, then re-run the same script (it reloads PM2 when apps already exist):

```bash
cd /var/www/remittance
git pull
bash deploy/server-setup.sh
```

Rebuild is included; run it whenever `NEXT_PUBLIC_*` values change.

## Rollback

1. Check out the previous known-good commit.
2. `bash deploy/server-setup.sh`

Database rollback is a restore, not a migrate reverse. Follow `docs/backup-restore.md`.

## Layout

| Path | Purpose |
| --- | --- |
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
