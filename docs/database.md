# Database

Application data lives in the PostgreSQL schema `app`. Supabase Auth (`auth`) and Storage (`storage`) are not altered. The Data API config exposes `public` and `graphql_public` only, so `app` is not reachable through the Supabase Data API.

`DATABASE_URL` is the privileged migration connection. It owns DDL and is the only connection allowed to insert platform finance grants. `DATABASE_URL_RUNTIME` is the API connection. On each checkout the pool runs `SET ROLE app_runtime`. That role can read and write tenant tables and can only `SELECT` from `app.platform_grants`. A main-agent or branch admin using the API therefore cannot grant `PLATFORM_FINANCE`.

Money is `bigint` minor units plus an explicit `char(3)` currency code. There is no `float` or `numeric` money column. Identifiers are `uuid`. Timestamps are `timestamptz`.

## Entity relationships

```mermaid
erDiagram
  main_agents ||--o{ sub_agents : branches
  main_agents ||--o{ memberships : employs
  sub_agents ||--o{ memberships : staffs
  app_users ||--o{ memberships : holds
  app_users ||--o{ platform_grants : "platform finance"
  main_agents ||--o{ customers : profiles
  customers ||--o{ customer_mobile_assignments : numbers
  customers ||--o{ customer_documents : files
  main_agents ||--o{ funding_facilities : "approved credit"
  sub_agents ||--o{ sub_agent_limits : cap
  memberships ||--o{ operator_limits : cap
  remittances ||--o{ funding_holds : holds
  main_agents ||--o{ ledger_accounts : books
  journal_entries ||--o{ journal_lines : posts
  ledger_accounts ||--o{ journal_lines : balance
  receipts ||--o{ receipt_allocations : attributes
  journal_entries ||--o{ receipt_allocations : repays
  customers ||--o{ remittances : sends
  customers ||--o{ remittances : receives
  remittances ||--o{ remittance_agent_participations : served_by
  memberships ||--o{ remittance_agent_participations : operator
```

`app_users.auth_user_id` stores the Supabase Auth user id. It is unique and has no foreign key into `auth.users`, so an empty PostgreSQL instance and the hosted project can both migrate without touching Auth.

## Access

`memberships.role` is `MAIN_ADMIN`, `BRANCH_ADMIN`, `OPERATOR`, or `DOCUMENT_REVIEWER`. `platform_grants.role` is only `PLATFORM_FINANCE`. Those are separate tables so a tenant role cannot be written as a platform role.

`app_users.disabled_at` disables the person. `main_agents.deactivated_at`, `sub_agents.deactivated_at`, and `memberships.deactivated_at` mark a tenant, branch, or membership inactive. Null means active. A membership authorizes a request only while the user, the membership, the branch, and the tenant are all active. Financial configuration is refused when the target tenant, branch, or membership is inactive.

A membership points at `(sub_agent_id, main_agent_id)`, which must exist on `sub_agents`. An operator limit and a remittance participation point at `(membership_id, sub_agent_id, main_agent_id)`, which must exist on `memberships`. A valid operator id and a valid branch id from a different main agent, or from a different branch of the same main agent, fail the foreign key.

An operator sees a transfer only through a `remittance_agent_participations` row. Customer ownership and branch membership do not grant that view.

## Customers

One `customers` row is one person inside one main agent. `customer_reference` is stable inside that tenant. There is no sender or receiver type on the profile. People are not merged because they share a name or a phone number. Both `remittances.sender_customer_id` and `remittances.receiver_customer_id` reference `(customer_id, main_agent_id)`, so a party from another tenant cannot be attached.

`customer_verification_sessions` is a first-service draft for one operator membership. A draft or abandoned session has no customer id. A phone number on the session does not attach a profile. The only approval verifier stored here is `FAKE`, and the API refuses to enable it when `NODE_ENV` is `production`. An approved session lets that operator serve the linked customer. It does not copy documents, remittances, or authentication, and it does not reveal transfers the operator did not handle.

On a customer's history, a transfer is visible to an operator only when that operator's participation is `SEND` and the customer is the sender, or `PAYOUT` and the customer is the receiver. Totals, counts, pages, search, exports, and receipt lookups use that same set. Participation rows are not created by a customer or mobile route. A draft, a review, a reference search, and a payout preview do not create them. `SEND` is written when that operator commits the transfer. `PAYOUT` is written when a serving payout operator performs the receiving workflow. Receipt names and amounts are stored on the remittance at commit and a trigger rejects later changes to those terms. `docs/transfers.md` is the state machine.

`customer_mobile_assignments.e164` matches `^\+[1-9][0-9]{1,14}$`. `is_active_contact` may be true only while `ended_at` is null, and `ended_at` cannot precede `assigned_at`. A partial unique index allows one active contact per customer. Another allows one current owner per number per main agent (`ended_at IS NULL`). An exclusion constraint on `(main_agent_id, e164, assigned range)` rejects overlapping ownership periods. A trigger rejects a new or updated assignment whose `assigned_at` is earlier than an existing assignment of the same number in the same tenant, so v1 does not accept backdated reassignments.

`customer_documents` stores type, issuing country, issue and expiry dates, an optional document number, an opaque `object_key`, the private bucket (`quarantine` or `final`), file name, content type, byte size, whether the bytes were received, optional sha256, scan status, review status, the previous version, the actor, and timestamps. `object_key` is 32 lowercase hex characters and cannot be an `http://` or `https://` URL. Content type is PDF, JPEG, or PNG, and byte size is at most 10 MiB. A final bucket requires a clean scan, and a clean scan requires received bytes. The table has no bytea column and no public URL column. `document_upload_grants` stores the sha256 of a one-time upload token, its expiry, and the actor. The raw token is not stored. `docs/documents.md` describes promotion and the file ACL.

## Financial balances

| Fact | Where it lives | What it means |
| --- | --- | --- |
| Approved credit | `funding_facilities.approved_credit_minor` | Policy ceiling for how much credit that main agent may draw in that currency. It is not cash and not a balance. |
| Prepaid | Sum of posted `journal_lines` on the `PREPAID` ledger account | Cash the main agent has loaded. Authoritative only as those lines. |
| Drawn credit | Sum of posted `journal_lines` on the `CREDIT_RECEIVABLE` account that record draws | Credit already used. |
| Outstanding usage | Drawn credit minus the sum of `receipt_allocations.amount_minor` attributed to repayment entries | What is still owed. |
| Held | Sum of `funding_holds.amount_minor` where `status = 'OPEN'` | Amount reserved against a transfer and not yet captured or released. |
| Branch cap | `sub_agent_limits.cap_minor` | Ceiling on how much of the main agent's funding that branch may use. It does not set money aside and does not raise prepaid or credit. |
| Operator cap | `operator_limits.cap_minor` | Optional tighter ceiling for one operator membership. A missing row means no extra cap. The branch cap and the facility still apply. |

Available to spend is computed when a posting routine runs. Main available is prepaid plus approved credit, minus drawn credit, minus open holds. Branch headroom is the branch cap minus that branch's outstanding usage minus its open holds. A capped operator uses the same headroom formula. Outstanding usage is captured hold amounts minus repayment allocations attributed to those holds. The branch and the operator record the same spend; capture does not post a second debit for either of them. Two branches may each be capped at the full facility. Neither cap reserves a private pool. A spend succeeds only when the remaining main-agent funding covers the full debit, including fees, and prepaid is consumed before credit is drawn. `docs/accounting.md` has the command examples.

Journal lines and open holds are the authoritative money facts. Approved credit and the two caps are authoritative policy limits. Prepaid, drawn credit, outstanding usage, held totals, and available-to-spend are projections. Do not store those projections as columns.

## Constraints the database enforces

- Amounts that represent money are nonnegative: approved credit, caps, holds, receipt amounts, allocations, source amount, fee, and total debit.
- `remittances.total_debit_minor = source_amount_minor + fee_minor`.
- A journal line has `debit_minor >= 0` and `credit_minor >= 0`, exactly one of them positive.
- A deferred constraint trigger rejects a journal entry whose debits do not equal its credits.
- A deferred constraint trigger rejects allocations whose sum exceeds the receipt amount.
- One enabled currency (`currencies.is_enabled` partial unique).
- One operator membership per `(main_agent_id, app_user_id)`.
- One serving operator per `(remittance_id, side)`.
- The mobile partial uniques, exclusion constraint, and backdating trigger described above.

## Invariants that need a posting routine

A `CHECK` constraint cannot see the other rows these rules depend on. The `app.finance_*` commands enforce them inside the locked transaction:

- Prepaid is consumed before credit is drawn.
- A spend cannot exceed prepaid plus remaining approved credit minus open holds.
- A branch cap and an operator cap do not create money. Each may be larger than the facility. The sum of branch usage still cannot exceed the main agent's remaining funding.
- Recording who served a transfer is an insert into `remittance_agent_participations`. It is not inferred from the customer or the branch.
- A profile read does not return a document object key. The HTTP API does not return one either. A file read still requires `DOCUMENT_REVIEWER` for that tenant, a clean scan, the final bucket, and a review that is not rejected. `app_runtime` can select the metadata table; that grant is not the file ACL. Document changes go through `app.document_*` functions. A trigger rejects a direct `app_runtime` insert or update.

## Roles

The migration creates `app_runtime` as `NOLOGIN`. The privileged user is granted that role `WITH INHERIT FALSE, SET TRUE`, so the API must `SET ROLE` and does not receive the privileges automatically. Grants cover `USAGE` on `app` and `SELECT`, `INSERT`, `UPDATE`, `DELETE` on its tables, then `REVOKE` write privileges on `app.platform_grants`. The financial migration also revokes insert, update, and delete on journal entries, journal lines, ledger accounts, funding holds, receipts, receipt allocations, funding facilities, branch caps, and operator caps. `app_runtime` executes the `app.finance_*` commands instead. Those functions are the only writers, and a trigger rejects updates and deletes of journal rows. `app.financial_adjustments` is selectable by `app_runtime` and is not writable by that role. `app.adjustment_approve` posts only when the approver is a different platform-finance user from the proposer. `app.reconcile_books` and `app.monitoring_signals` report rows and do not post.
