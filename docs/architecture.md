# Architecture

Module 1 is the development template. It runs a web app, an API, and Prisma migrations against the local Supabase stack. It does not implement remittance business behavior. The business rules live in `docs/domain.md`.

## Layout

```text
apps/web          Next.js App Router on port 3000
apps/api          Fastify REST API on port 3001
packages/db       Prisma schema, SQL migrations, and the database client
packages/contracts Zod schemas for API payloads
supabase          Local Supabase CLI configuration
docs              Domain rules, this architecture note, and test instructions
```

The web app and the API are separate processes. The web app does not open a database connection. It sends the caller's Supabase access token to the API and renders only what that API returns. The API checks the database from `GET /health/ready` and from the authenticated desk routes. In development the API allows browser calls from `http://127.0.0.1` and `http://localhost`. In production the allowed browser origin is `WEB_ORIGIN`.

## Local Supabase stack

Development uses one PostgreSQL database: the database started by the Supabase CLI. Do not add a Docker Compose file or a second PostgreSQL container.

`pnpm exec supabase start` starts PostgreSQL, Auth, and Storage. The default local ports are:

| Service | URL |
| --- | --- |
| API | `http://127.0.0.1:54321` |
| Postgres | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| Studio | `http://127.0.0.1:54323` |

`pnpm exec supabase status` prints the actual local URLs and keys. The password `postgres` is the local default, not a production secret.

Prisma and the API use the direct Postgres port `54322`. Do not point migrations at the pooler port.

## Who owns which tables

Supabase owns Auth, Storage, and its internal schemas. Prisma owns application tables in the PostgreSQL schema `app`. That schema is not listed in the Data API `schemas` array. The local config is `supabase/config.jsonc` (Supabase CLI 3.4). `auto_expose_new_tables` is false. The Fastify app is the application API.

- Application SQL belongs only in `packages/db/prisma/migrations`.
- Do not add application tables under `supabase/migrations`. Those files run with the Supabase CLI and would become a second source of truth.
- Do not introspect the Auth or Storage schemas into `schema.prisma`.

The checked-in migrations are the baseline plus the `app` schema. `docs/database.md` defines the entities, the money columns, and which balances are projections.

`DATABASE_URL` is the privileged migration connection. `DATABASE_URL_RUNTIME` is the API connection. The API pool runs `SET ROLE app_runtime` before it uses the connection. That role cannot write `app.platform_grants`, and it cannot write journal rows, holds, receipts, or balance projections directly. Financial commands are `app.finance_*` functions.

`prisma migrate diff` does not model the checks, the exclusion constraint, the triggers, the financial functions, the document functions, the transfer functions, the reconciliation functions, the adjustment table grants, or the role grants in the application migration. If a later diff proposes dropping those objects, do not apply that drop. Do not apply a diff that drops Auth or Storage objects. Document buckets are private and are configured for local Supabase Storage. Application SQL does not create them.

## Authentication

The API verifies a Supabase Auth access token with `SUPABASE_JWT_SECRET` (HS256, audience `authenticated`). It uses the `sub` claim only. Role names in the token are ignored. `docs/permissions.md` is the role and action matrix. Health checks stay unauthenticated.

## Health checks

`GET /health/live` reports that the API process is up. It does not touch the database.

`GET /health/ready` runs `SELECT 1` through the Prisma client and the `pg` pool. The pool times out after 5 seconds. A reachable database returns `200` and `{ "status": "ready" }`. Any failure returns `503` and `{ "status": "unavailable" }`. The response and the API logs do not include the connection string or the database error.

## Rebuild the local stack from zero

This deletes the local Supabase database volume, creates a new PostgreSQL, Auth, and Storage stack, then reapplies the Prisma migrations.

```powershell
pnpm exec supabase stop --no-backup
pnpm exec supabase start
pnpm db:migrate
pnpm db:seed
```

`pnpm db:migrate` runs `prisma migrate deploy`. It applies the SQL files already committed under `packages/db/prisma/migrations`. It does not invent a schema from the database.

`supabase db reset` also drops application tables, because they live in the same database. After a reset, run `pnpm db:migrate` and `pnpm db:seed` again. Do not copy Prisma SQL into `supabase/migrations` to make reset apply them.

Confirm the rebuilt database:

```powershell
curl.exe http://127.0.0.1:3001/health/ready
```

With the API running and Supabase started, the response is `200`. After `pnpm exec supabase stop`, the same request is `503`.
