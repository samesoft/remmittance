# Testing

Unit tests do not need Docker or PostgreSQL. The readiness check against a real database is a separate manual check.

## Unit tests, lint, and types

From a fresh checkout, after the install and generate steps in the README:

```powershell
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm test` covers:

- health payload schemas accept the live and ready contracts and reject anything else
- the database probe returns true only when `SELECT 1` resolves
- the database probe returns false when the query throws, without rethrowing the connection error
- `GET /health/live` returns `200` and does not call the database
- `GET /health/ready` returns `200` when the probe succeeds
- `GET /health/ready` returns `503` and `{ "status": "unavailable" }` when the probe fails or throws
- environment errors name the invalid field and do not include the database URL

## Readiness with PostgreSQL available

Start the Supabase stack, apply migrations, and start the API:

```powershell
pnpm exec supabase start
pnpm db:migrate
pnpm --filter @remit/api dev
```

In another terminal:

```powershell
curl.exe -i http://127.0.0.1:3001/health/live
curl.exe -i http://127.0.0.1:3001/health/ready
```

Expected results:

- `/health/live` returns `200` and `{ "status": "live" }`
- `/health/ready` returns `200` and `{ "status": "ready" }`

The web app is started with `pnpm --filter @remit/web dev` and opens at `http://127.0.0.1:3000`. `pnpm dev` starts the web app and the API together.

## Readiness with PostgreSQL unavailable

Leave the API running. Stop only the Supabase stack:

```powershell
pnpm exec supabase stop
curl.exe -i http://127.0.0.1:3001/health/ready
curl.exe -i http://127.0.0.1:3001/health/live
```

Expected results:

- `/health/ready` returns `503` and `{ "status": "unavailable" }`
- the body does not contain `DATABASE_URL`, the password, or `postgresql://`
- `/health/live` still returns `200`

Start the stack again with `pnpm exec supabase start`. The existing migrations stay applied until the volume is removed. Readiness returns `200` again without another migration.

To prove a closed port rather than a stopped stack, point a throwaway shell at an unused port and start the API there. Do not save that URL into `.env`:

```powershell
$env:DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:59999/postgres"
$env:API_PORT = "3001"
pnpm --filter @remit/api dev
```

`/health/ready` returns `503`. The connection attempt stops within about 5 seconds.
