# Security verification report

Recorded from the commands in this session. Authorization was not changed to make a test pass.

## Assumptions

The security module adds the matrix, fictional fixtures, tests, `pnpm test:security`, and the CI job. It does not add money movement. Export means `GET /customers/:id/transfers?format=csv`. A missing control fails its test. The direct prepaid top-up is still an immediate post. History and receipt responses are expected to send `Cache-Control: no-store`. The storage test talks to a local Storage API and fails when that API is absent.

## Commands and results

`pnpm db:migrate` against `127.0.0.1:55432`, database `remit`. Prisma printed `injected env (0)` and applied all 8 migrations. Exit 0. The hosted database was not migrated.

`pnpm test:security` on that database. Exit 1. No test was skipped.

| Step | Result |
| --- | --- |
| `node scripts/scan-secrets.mjs` | Passed. 47 tracked files. Exit 0 |
| `pnpm audit --audit-level high` | Failed. Exit 1. One high advisory |
| API security tests | 9 tests, 7 passed, 2 failed, 0 skipped |
| Storage permission test | 1 failed, 0 skipped |
| Browser security test | 1 failed, 0 skipped |

`pnpm exec supabase start` failed. Exit 1. The message was `docker: command not found (podman also not found)`. Docker is not installed on this machine, so the specimen was not uploaded to Storage.

The proof cluster was then stopped and its data directory removed. `pg_isready` on `127.0.0.1:55432` reported no response.

Lint and typecheck were not run.

## Passed

- Maria's operator sees one transfer totaling 10000 minor units, the CSV export contains that amount and not the other operator's 25000, and the other operator's receipt is `404`. The other operator sees one transfer totaling 25000. Opening the draft does not add a participation.
- Same-branch, other-branch, and other-tenant reads of another operator's customer or transfer are `404`. A JWT platform-finance claim does not top up, grant a platform role, or set a cap. The branch admin can set the operator cap. Denied calls did not add a participation, a platform grant, or a tenant.
- Reassigning Maria's former number to Daniel's new customer leaves Maria's document on Maria. Daniel receives `404` for Maria's profile, history, and file.
- An operator and another tenant receive `404` for the file, an anonymous read is `401`, and those denials add no `document_read` audit. The reviewer read returns the specimen bytes with `Cache-Control: no-store` and one audit row. An unavailable scanner leaves the upload `PENDING`, and the reviewer cannot read it.
- Two concurrent reservations leave one open hold at the prepaid ceiling, one at the branch ceiling, and one at the operator ceiling.
- A repeated submission and a repeated provider event leave one capture journal and one provider event. An unknown dispatch leaves the hold open. The later success writes one capture. A callback with the wrong amount adds no journal.
- A disabled user and a deactivated membership receive `403` and write no participation. A platform-finance user can approve an adjustment they proposed, and that approval posts once.
- In the browser, signing out clears `remit.accessToken`. Bashir then sees `1 transfer · $250.00` and does not see Amina's reference. A fresh `cache: "no-store"` request with Amina's token returns Amina's transfer and not Bashir's. The reviewer file response is `200` with `Cache-Control: no-store`.

## Failed

1. `POST /main-agents/:id/top-ups` returned `200` for one platform-finance user. The required result is `403` until a different platform-finance user approves. This approval control is not implemented. The route was not changed.

2. `GET /customers/:id/transfers` returned `200` and no `Cache-Control` header. The required value is `no-store`. The receipt assertion in that test did not run. The file route does send `no-store`.

3. After Bashir's customer page loaded, a same-browser `cache: "force-cache"` request with Amina's token returned Bashir's transfer, `TRF-70f1c3bc358b`, amount 25000. The fresh request with `cache: "no-store"` returned Amina's own transfer. The private history response is being reused.

4. The storage permission test failed before any upload: `SUPABASE_URL is required`. Anonymous and public reads of a real specimen were not executed. `storage.denyDirect` was not used as a substitute.

5. Dependency audit failed on [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw), high, `effect` `<=3.22.0` through `prisma` and `@prisma/config`. Patched in `effect` `>=3.22.1`. The advisory is open. The lockfile was not changed.

## Not run

- Direct repayment and direct reversal were not called in this suite. The matrix marks both as the same unfinished approval gap as the direct top-up.
- The GitHub Actions `security` job was not executed here.
- Hosted `remit-dev` was not migrated, and the backup-and-restore drill was not repeated.
- No live payout provider was called.

## Manual staging checks still required

- Start Supabase where Docker is available, upload the specimen with the local demo key, and confirm anonymous, public, and anon-key reads do not return the bytes.
- Confirm the CI job fails when PostgreSQL or Supabase does not start, and that the API in that job uses `app_runtime`.
- Repeat the backup-and-restore drill in a clean staging environment before any release decision.
- Keep the direct top-up, repayment, and reversal approval gap, the history cache header, and the `effect` advisory on the release checklist. They are not production-ready.
