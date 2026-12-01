# Remittance platform

Development template for an enterprise remittance application. The database schema is in `docs/database.md`. Domain rules are in `docs/domain.md`. The API still exposes only health checks.

## Prerequisites

- Node.js 22.19 or later
- pnpm 10.34.9
- Docker, running, for the Supabase CLI
- The Supabase CLI is installed by `pnpm install` as the pinned `supabase` package. Use `pnpm exec supabase`.

Enable pnpm with Corepack:

```powershell
corepack enable
corepack prepare pnpm@10.34.9 --activate
```

pnpm 10.34.9 is the latest 10.x release. Node.js 22.19 ships Corepack 0.34, which launches that release. Corepack 0.34 cannot launch pnpm 11 or 12.

## Fresh checkout

Run these commands from the repository root in PowerShell:

```powershell
corepack enable
corepack prepare pnpm@10.34.9 --activate
pnpm install
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env
Copy-Item apps\web\.env.example apps\web\.env.local
Copy-Item packages\db\.env.example packages\db\.env
pnpm db:generate
pnpm exec supabase start
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Then replace `replace-with-local-anon-key` and `replace-with-local-service-role-key` with the values from:

```powershell
pnpm exec supabase status
```

The local database password in the example URL is the Supabase default, `postgres`.

`pnpm dev` starts:

- Web: `http://127.0.0.1:3000`
- API liveness: `http://127.0.0.1:3001/health/live`
- API readiness: `http://127.0.0.1:3001/health/ready`

Check the API:

```powershell
curl.exe -i http://127.0.0.1:3001/health/live
curl.exe -i http://127.0.0.1:3001/health/ready
```

`/health/live` returns `200` when the process is up. `/health/ready` returns `200` when Postgres answers `SELECT 1`, and `503` when it does not. Neither response includes the database URL.

## Scripts

| Command | What it runs |
| --- | --- |
| `pnpm dev` | Web and API together |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Unit tests. They do not need a database |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:migrate` | Apply committed SQL migrations |
| `pnpm db:seed` | Load the fictional two-tenant seed |
| `pnpm exec supabase start` | Start the local Supabase stack |
| `pnpm exec supabase stop` | Stop the local Supabase stack |
| `pnpm build` | Production Next.js build |
| `pnpm deploy:migrate` | Generate Prisma client and apply migrations |
| `bash deploy/server-setup.sh` | Production install, build, migrate, PM2 (see `docs/deploy.md`) |

## Rebuild the local stack from zero

This deletes the local database volume and reapplies Prisma migrations. Application tables come only from `packages/db/prisma/migrations`.

```powershell
pnpm exec supabase stop --no-backup
pnpm exec supabase start
pnpm db:migrate
```

Details, including why Supabase migrations are not used for application tables, are in `docs/architecture.md`. Test steps are in `docs/testing.md`.
