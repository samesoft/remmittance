# Security scanning

`pnpm test:security` runs both scanners before the API tests. A finding stays visible. The command does not pass by hiding it.

## Secrets

`node scripts/scan-secrets.mjs` reads tracked files only. It fails when a tracked file contains:

- a `postgresql://` or `postgres://` URL with a password
- a Supabase service-role JWT other than the published local demo key
- an AWS access key id

Placeholders that start with `replace-with`, CI test secrets such as `ci-browser-secret`, and the local demo anon and service-role JWTs are the only allowlisted token values. Those demo JWTs are accepted only by the storage test, and only when `SUPABASE_URL` is `127.0.0.1` or `localhost`.

The only allowlisted database URL is `postgresql://postgres:postgres@localhost` or `127.0.0.1`. That is the password of the disposable CI and local proof databases. Any other user, password, or host fails the scan. A template such as `postgresql://postgres:${secret}@127.0.0.1` is test code, not a stored password, and is ignored.

`packages/db/.env` is gitignored. It is not a clean scan. Do not commit it.

## Dependencies

`pnpm audit --audit-level high` fails the security command when a high or critical advisory is present. Record each advisory here with the package, the advisory URL, the severity, and whether it is still open. Do not add an override or an audit ignore unless the row below says the advisory is accepted and why.

| Advisory | Package | Severity | Disposition |
| --- | --- | --- | --- |
| [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) | `effect` `<=3.22.0`, through `packages/db` → `prisma` → `@prisma/config` | high | Open. `pnpm audit --audit-level high` reported it on 30 November 2026. Patched in `effect` `>=3.22.1`. Not accepted. The lockfile was not changed. |

## Required services

The security command exits non-zero when `SCHEMA_TEST_DATABASE_URL` is missing or when a mandatory test is skipped. The storage test throws when `SUPABASE_URL` is missing or the local Storage API cannot be reached. It does not fall back to the in-memory store. The other steps still run, and the command exits non-zero at the end.

The GitHub Actions job `security` creates a new PostgreSQL database, applies the migrations, starts local Supabase, and runs the application with `DATABASE_URL_RUNTIME` through the `app_runtime` role. If Supabase or PostgreSQL is unavailable, the job fails.
