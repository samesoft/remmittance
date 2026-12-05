# Go-live checklist

This repository is a staging release. It is not a live-money release. `PAYOUT_PROVIDER` accepts `off` or `fake` only. Production rejects `fake`. There is no live payout provider, and this checklist does not treat the fake provider as one.

Complete every item below before any real customer, real document, or real institution is connected. An empty box means the control is not done.

## Independent security review

- [ ] A reviewer who did not build the posting, document, or payout code has reviewed the current tree.
- [ ] The review covers token verification, `app_runtime` grants, the document buckets, callback signatures, and the adjustment approval path.
- [ ] Findings are recorded outside this file. This file does not claim that review has happened.

## Role review

- [ ] Every platform-finance grant has a named owner and a second person who can approve adjustments.
- [ ] Main-admin and branch-admin memberships were checked against `docs/permissions.md`. Those roles do not receive customer history or document files.
- [ ] Document-reviewer memberships were granted on purpose. An operator membership does not include file read.
- [ ] Disabled users, inactive branches, and inactive tenants were listed and confirmed.

## Secrets

- [ ] `DATABASE_URL`, `DATABASE_URL_RUNTIME`, `SUPABASE_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and `PAYOUT_CALLBACK_SECRET` are present only in the secret store.
- [ ] No secret is committed. Placeholder values that start with `replace-with` are rejected in production.
- [ ] The runtime database role is `app_runtime`. It cannot insert platform grants, journals, holds, receipts, or adjustment rows.
- [ ] Staging and production secrets are different.

## Recovery testing

- [ ] `docs/backup-restore.md` was followed on a clean staging database, including both private document buckets.
- [ ] A restored document row still points at the restored object, and the byte size matches.
- [ ] The restore was not performed against the hosted development database.

## Production scanning

- [ ] `DOCUMENT_SCANNER=fake` is unset in production. The application rejects that setting.
- [ ] A real scanner is configured. An unavailable scanner leaves the file in the quarantine bucket and unreadable.
- [ ] A rejected scan cannot be previewed.

## Data retention and deletion

- [ ] A written retention period exists for customers, transfers, journals, audit rows, and documents.
- [ ] A deletion or restriction procedure exists that does not rewrite a posted journal. Journals are immutable; a correction is a new entry.
- [ ] Ending a mobile assignment does not delete the previous customer's transfers or documents.
- [ ] This application does not yet implement that procedure.

## Licensing and KYC/AML

- [ ] The operating entity's money-transmission or equivalent license is identified for each corridor.
- [ ] Sanctions, identity, and record-keeping obligations are assigned to a person.
- [ ] The fake customer verifier is disabled. `CUSTOMER_VERIFIER=fake` is rejected in production and is not a KYC control.
- [ ] This application does not yet collect beneficial ownership, source of funds, or a sanctions result.

## Provider settlement reconciliation

- [ ] A settlement file or statement from a real payout institution can be matched to captured holds.
- [ ] `GET /reconciliation/books` is run on a schedule and a non-zero finding stops release of further payouts.
- [ ] `GET /monitoring/signals` is watched for stuck holds, failed scans, failed outbox rows, and unresolved submissions.
- [ ] An unresolved provider result stays `UNKNOWN`. It is not released and it is not submitted again.
- [ ] No such institution is connected. The fake provider does not settle.

## Unfinished controls

These are present on purpose and are not production-ready:

- Live payouts are disabled. The only provider values are `off` and `fake`.
- Direct `POST /main-agents/:id/top-ups`, repayment, and reversal still post without opening Financial controls. The desk funding screen uses `POST /adjustments`, and a platform finance user who can open that page approves it, including the proposer. The direct routes remain for the automated posting tests.
- Reconciliation reports breaks. It does not repair them.
- Monitoring returns rows. It does not page a person.
- Customer verification and document scanning have test doubles only.
- Non-production document storage can be memory. A memory store is not a backup.
- One currency, shared non-guaranteed caps, and prepaid-first spending are the whole funding model.
- No retention job, no sanctions screening, and no license record exist in the database.
