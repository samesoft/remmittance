# Database

Application data lives in the PostgreSQL schema `app`. Supabase Auth (`auth`) and Storage (`storage`) are not altered. The Data API config exposes `public` and `graphql_public` only, so `app` is not reachable through the Supabase Data API.

`DATABASE_URL` is the privileged migration connection. It owns DDL and is the only connection allowed to insert platform finance grants. `DATABASE_URL_RUNTIME` is the API connection. On each checkout the pool runs `SET ROLE app_runtime`. That role can read and write tenant tables and can only `SELECT` from `app.platform_grants`. A main-agent or branch admin using the API therefore cannot grant `PLATFORM_FINANCE`.

Money is `bigint` minor units plus an explicit `char(3)` currency code. There is no `float` or `numeric` money column. Identifiers are `uuid`. Timestamps are `timestamptz`.

A percentage fee is an exact integer ratio, not a float. The fee is `principal_minor × numerator / denominator`, rounded once to the source currency's minor unit. Rounding is half-up: a remainder of half a minor unit or more rounds away from zero. A missing approved rate is not a fee of zero. A published fee or commission plan records who published it and when. The person who saved the draft may be that publisher. A published row stays immutable, and publishing does not post money.

## Entity relationships

```mermaid
erDiagram
  platform_companies ||--o{ main_agents : hosts
  main_agents ||--o{ sub_agents : branches
  main_agents ||--o{ memberships : employs
  sub_agents ||--o{ memberships : staffs
  app_users ||--o{ memberships : holds
  app_users ||--o{ platform_grants : "platform roles"
  app_users ||--o{ staff_invitations : invites
  main_agents ||--o{ staff_invitations : "tenant scope"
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

`memberships.role` is `MAIN_ADMIN`, `BRANCH_ADMIN`, `OPERATOR`, `DOCUMENT_REVIEWER`, `MAIN_AGENT_ADMIN`, or `SUB_AGENT_ADMIN`. `platform_grants.role` is `PLATFORM_FINANCE`, `PLATFORM_ADMIN`, or `PLATFORM_COMPLIANCE`. Those are separate tables so a tenant role cannot be written as a platform role. Existing rows keep `MAIN_ADMIN` and `BRANCH_ADMIN`. Posting checks still recognize those two values. `DOCUMENT_REVIEWER` stays a separate membership and is not an ordinary staff-management role. `app_runtime` still cannot insert or update `platform_grants`, so it cannot grant `PLATFORM_ADMIN` directly. `app.provision_platform_user` is the checked writer for a later platform user: it runs as the migration owner, requires an active platform administrator, and writes the password only to Auth. `app.update_platform_sign_in` lets an active platform administrator set a platform user's username and password without the current password. `app_runtime` still cannot update `auth.users` directly. `app.role_menu_grants` stores the menu routes assigned to a role. `app.set_single_platform_role` replaces a platform user's grants with one platform role and leaves memberships in place. `app_runtime` still cannot delete `platform_grants` directly.

## Organization profile

v1 stores one platform company in `platform_companies`. A single-row check rejects a second company. A main agent is a tenant under that company. `main_agents.platform_company_id` is nullable until the company row exists and each tenant is linked. A sub-agent remains a branch of exactly one main agent. `sub_agents` still has a unique `(main_agent_id, code)`, so one tenant cannot reuse a branch code and two tenants can. The composite foreign key from `memberships` to `(sub_agent_id, main_agent_id)` rejects a membership whose branch belongs to another tenant. A before-write trigger rejects an update that changes `sub_agents.main_agent_id`, so a branch cannot be moved by editing its parent. The same composite foreign key on `staff_invitations` rejects a branch that is outside the invitation's tenant.

Address fields live on `platform_companies`, `main_agents`, and `sub_agents`. There is no address table in v1. Each row has address line 1, optional line 2, locality, optional region, optional postal code, and an ISO country code. Region and postal code are optional because not every country uses them. `name` on a main agent or branch remains the display name already used by the application. `legal_name` is the legal company or branch name. `trading_name` is optional. These profile columns are not balances and do not store passwords.

`organization_status` is `DRAFT`, `ACTIVE`, or `SUSPENDED`. Existing tenants and branches are backfilled from `deactivated_at`: null becomes `ACTIVE`, and a timestamp becomes `SUSPENDED`. The before-write trigger keeps that timestamp aligned. `ACTIVE` clears it. `DRAFT` and `SUSPENDED` set it when it is empty. Spending still treats a draft as inactive. Signing in, creating the branch administrator, and adding operators still see a draft. A suspended branch stays hidden from sign-in and cannot add users. `staff_access_status` is `INVITED`, `ACTIVE`, or `DISABLED` on `app_users` and `memberships`. Existing people are backfilled from `disabled_at`, and existing memberships from `deactivated_at`. `INVITED` and `DISABLED` set the matching timestamp so those rows are not active for the current API. Customer profiles stay in `customers` and are not staff accounts.

`sub_agents.registration_key` is the idempotency key for creating a branch. `staff_invitations.idempotency_key` does the same for an operator invitation. `accepted_app_user_id` records which application user accepted the invitation. The raw token is still not stored.

`main_agents.registration_key` is a unique platform idempotency key for the setup wizard. `registration_hash` is the hash of that request body. A repeated key with the same body returns the original agent. `staff_invitations.delivery_status` is `PENDING`, `SENT`, or `FAILED`. `invitee_name` stores the invited person's display name. The raw token is still not a column.

`staff_invitations` stores the email, exactly one role, the tenant or branch scope, the inviter, the expiry, the status (`PENDING`, `ACCEPTED`, `REVOKED`, or `EXPIRED`), and `accepted_at`. A platform invitation has no tenant. A main-agent invitation names the tenant and no branch. A branch invitation names both, and the branch must belong to that tenant. A pending invitation is unique for the same email, role, and scope. `token_sha256` may store a 64-character hex hash. The raw invitation token is not a column. Audit metadata drops `token`, `token_sha256`, `password`, and `access_token`. The existing unique membership key still rejects a second row for the same user, role, and branch, including a row that is no longer active.

Sensitive creates, profile changes, activation, suspension, staff-access changes, and invitation changes insert `audit_events`. The actor is `updated_by`, `created_by`, or the inviter. The metadata names the changed fields and the resulting status. It does not copy a password or a raw token.

Profile columns added to existing `main_agents` and `sub_agents` are nullable. This migration does not invent legal names, registration numbers, emails, phones, addresses, timezones, or platform-company links for rows that already exist. Before those columns become required, each existing tenant and branch needs a backfill from the business's own records:

- `main_agents.platform_company_id`
- `legal_name`
- `email`
- `phone`
- `timezone`
- `address_line1`
- `locality`
- `country_code`

`trading_name`, `registration_number`, `address_line2`, `region`, and `postal_code` can remain empty. `name` must not be copied into `legal_name` by a script. The fictional seed fills Harborlight Exchange, its Market Desk and North Desk, and the one platform company. Kindred Route is left incomplete on purpose so the nullable columns stay visible.

`legal_setup_status` is `SETUP_REQUIRED` or `COMPLETE`. Existing main agents and sub-agents stay `SETUP_REQUIRED` until their own legal fields are saved. The migration does not copy `platform_companies.registration_number` and does not insert registration rows. A main agent's legal name, trading name, registered address, registration country, optional region, and business contact stay on `main_agents`. A sub-agent's outlet name stays in `name`, and its operating address stays on `sub_agents`. `legal_relationship` is `BRANCH_OF_MAIN_AGENT` or `SEPARATELY_REGISTERED_SUB_AGENT` only when a person sets it. A branch references the parent through `main_agent_id` and does not store the parent's registration identifier. `organization_registrations` holds many records per main agent or sub-agent. `organization_registration_documents` links a file name to one of those records and does not store customer document bytes.

A legal setup case keeps the draft separate from the last approved profile. `agent_receipt_business_name` still reads the approved legal name, never the draft name, for a transfer that has no stored receipt snapshot. A transfer issued after local issuer setup stores the permitted display fields and template version on `transfer_receipt_issues`. Reprints read that row. A payout row may name a paying branch from another main agent. The row stays on the transfer's main agent. A published `receipt_issuer_versions` row with no outlet is the default for that receipt type and applies to every agent. A published row for an outlet replaces that default for that outlet. The legal issuer is the party on the row that applies. A default uses each agent's own approved legal entity and does not substitute the platform company. It is not inferred from the credit facility or from the user who prints. `app_runtime` cannot insert or update those issuer or snapshot rows except through the receipt functions. `agent_documents` and `agent_document_upload_grants` store agent evidence in the existing private quarantine and final buckets. They are not customer document rows. `app_runtime` cannot insert or update those file rows except through the agent document functions. An approved required registration whose `expires_on` is past, on a published rule whose `expiry_restriction` is `BLOCK_NEW_TRANSFERS`, stops a new transfer from entering payout. The earlier remittance and the approval record stay.

`agent_requirement_versions` is a versioned checklist separate from customer forms. A published row is unique for optional country, optional region, jurisdiction basis (`BUSINESS_REGISTRATION` or `OUTLET_OPERATION`), entity type, and sub-agent legal relationship. A blank country is the default for every country and has no region. A country row replaces that default. A region row overrides the country row. The platform admin who wrote the draft can publish it. `no_documents_required` is an explicit approval. No published match means configuration is needed. These demonstration rules are not a statement of law.

`app_users.disabled_at` disables the person. `main_agents.deactivated_at`, `sub_agents.deactivated_at`, and `memberships.deactivated_at` mark a tenant, branch, or membership inactive. Null means active. A draft branch also has `deactivated_at` set, and it still cannot spend, but its administrator can sign in. A suspended branch cannot. Financial configuration is refused when the target tenant, branch, or membership is inactive.

A membership points at `(sub_agent_id, main_agent_id)`, which must exist on `sub_agents`. An operator limit and a remittance participation point at `(membership_id, sub_agent_id, main_agent_id)`, which must exist on `memberships`. A valid operator id and a valid branch id from a different main agent, or from a different branch of the same main agent, fail the foreign key.

An operator sees a transfer only through a `remittance_agent_participations` row. Customer ownership and branch membership do not grant that view.

## Customers

One `customers` row is one person inside one main agent. `customer_reference` is stable inside that tenant. There is no sender or receiver type on the profile. People are not merged because they share a name or a phone number. Both `remittances.sender_customer_id` and `remittances.receiver_customer_id` reference `(customer_id, main_agent_id)`, so a party from another tenant cannot be attached.

`customer_verification_sessions` is a first-service draft for one operator membership. A draft or abandoned session has no customer id. A phone number on the session does not attach a profile. The only approval verifier stored here is `FAKE`, and the API refuses to enable it when `NODE_ENV` is `production`. An approved session lets that operator serve the linked customer. It does not copy documents, remittances, or authentication, and it does not reveal transfers the operator did not handle. `operator_customer_access` records that this operator entered the customer's current mobile. That row lets them serve the customer for a new send. It is not a verification, and it does not open documents or a payout.

On a customer's history, a transfer is visible to an operator only when that operator's participation is `SEND` and the customer is the sender, or `PAYOUT` and the customer is the receiver. Totals, counts, pages, search, exports, and receipt lookups use that same set. Participation rows are not created by a customer or mobile route. A draft, a review, a reference search, and a payout preview do not create them. `SEND` is written when that operator commits the transfer. `PAYOUT` is written when a serving payout operator performs the receiving workflow. Receipt names and amounts are stored on the remittance at commit and a trigger rejects later changes to those terms. `docs/transfers.md` is the state machine.

`customer_mobile_assignments.e164` matches `^\+[1-9][0-9]{1,14}$`. `is_active_contact` may be true only while `ended_at` is null, and `ended_at` cannot precede `assigned_at`. A partial unique index allows one active contact per customer. Another allows one current owner per number per main agent (`ended_at IS NULL`). An exclusion constraint on `(main_agent_id, e164, assigned range)` rejects overlapping ownership periods. A trigger rejects a new or updated assignment whose `assigned_at` is earlier than an existing assignment of the same number in the same tenant, so v1 does not accept backdated reassignments.

Customer form rules live in `customer_form_versions`, `customer_form_fields`, and `customer_form_document_requirements`. A published row cannot be edited; a new draft is a new version of the same form key. An intake session stores the exact version id it resolved. Sender registration selects the published form for the serving outlet's operating country, then the published default sender form. The sender's residence country is the branch country when that branch has one, and otherwise the main agent's country. The operator does not choose it. A receiver's destination country is still entered on the transfer. An intake session stores the exact version id and outlet country it resolved. Two different form keys published for the same country, region, and role are rejected. Stable names and profile facts stay on `customers`: `given_name`, `middle_name`, `family_name`, residence country and region, nationality, address, date of birth, occupation, employment status, and employer. Extra answers are rows in `customer_intake_answers`, keyed by the catalog field and the pinned version. A WhatsApp invitation stores the SHA-256 of its secret, an expiry, a status, and the scope. The raw secret is not stored. A short-lived browser session is a separate hash. Provider delivery status is separate from the operator status `NOT_SENT`, `SENT`, `IN_PROGRESS`, `SUBMITTED`, `EXPIRED`, or `CANCELLED`. Intake document slots live in `intake_document_captures` and stay in quarantine. `intake_extraction_fields` stores suggestions, confidence, and a confirmed value separately. A form document rule records whether the back is required. A label change does not add a column. Phones stay in `customer_mobile_assignments`. Regional sending rules live in `sending_rule_versions`. A country default and an optional region rule each choose `INHERIT`, `SET_AMOUNT`, or `NO_THRESHOLD` for the single-transfer check and the calendar-month check. Published rows are immutable. The active row is the published version whose effective date is the latest on or before the local date in `main_agents.compliance_timezone`. Optional tighter limits live in `customer_sending_limits` and are not copies of the regional amounts. Transfer purposes are stable codes in `transfer_purposes`. A transfer stores the accepted code and label on `remittances`. The seeded labels are examples, not legal thresholds. Submission reserves one row in `sender_usage_entries` for that sender, tenant, and calendar month. A later rejection, cancellation before payout, or confirmed non-payment releases that row once. A provider timeout does not. `sender_limit_evaluations` stores the decision and is immutable. `compliance_cases` records one case when a threshold is exceeded. A reviewer decision is an append-only row in `compliance_case_events`. `compliance_review_grants` is the explicit tenant-scoped compliance reviewer permission and is not implied by a staff role. Approval does not update `sending_rule_versions`, `customer_sending_limits`, or the counted usage row. Operator review status adds `CORRECTION_REQUESTED`, `APPROVED`, and `REJECTED`. The intake stays `DRAFT` until approval, which sets `SUBMITTED`, the customer, and `APPROVED` together. `intake_review_grants` is the explicit tenant-scoped review permission. Expired and rejected captures keep `retain_until` for 14 days. A purge then deletes those quarantine bytes and clears the temporary extraction values. Approved bytes are copied to the final document and the quarantine copy is not kept.

`payout_desk_settings` is one row. `otp_required` starts false. While it is false, recording a payout does not ask for a code. While it is true, `payout_otp_challenges` stores the SHA-256 of a six-digit code, the receiver mobile it was issued for, an expiry five minutes later, and a consumed time. The raw code is not stored. A new code is refused for 30 seconds while an earlier code for that transfer is still open. Five wrong entries consume the code. The number has to be that receiver's current active mobile in the transfer's main agent. `app_runtime` cannot read the table; the payout functions are the only writers.

`customer_documents` stores type, issuing country, an optional issue date, and an expiry date that a passport must have and that other document types may omit, an optional document number, an optional recorded legal name, a single-name review flag, an opaque `object_key`, the private bucket (`quarantine` or `final`), file name, content type, byte size, whether the bytes were received, optional sha256, scan status, review status, whether the row is the customer's one active document, the previous version, the actor, and timestamps. A partial unique index allows one active document per customer. An active row has received bytes, a clean scan, the final bucket, and a review that is not rejected. A legal name with no space sets `single_name_review` and is not copied into `given_name` or `family_name`. A payout document also stores `identity_given_name`, optional `identity_middle_name`, and `identity_family_name`. Those parts are copied onto the customer only when this row becomes the customer's first active document and the recorded legal name contains a space. A later active document does not copy them. The copy does not change a transfer receipt. `object_key` is 32 lowercase hex characters and cannot be an `http://` or `https://` URL. Content type is PDF, JPEG, or PNG, and byte size is at most 10 MiB. A final bucket requires a clean scan, and a clean scan requires received bytes. The table has no bytea column and no public URL column. `document_upload_grants` stores the sha256 of a one-time upload token, its expiry, and the actor. The raw token is not stored. `docs/documents.md` describes promotion and the file ACL.

## Financial balances

| Fact | Where it lives | What it means |
| --- | --- | --- |
| Approved credit | `funding_facilities.approved_credit_minor` | Policy ceiling for how much credit that main agent may draw in that currency. It is not cash and not a balance. |
| Prepaid | Sum of posted `journal_lines` on the `PREPAID` ledger account | Cash the main agent has loaded. Authoritative only as those lines. |
| Drawn credit | Sum of posted `journal_lines` on the `CREDIT_RECEIVABLE` account that record draws | Credit already used. |
| Outstanding usage | Drawn credit minus the sum of `receipt_allocations.amount_minor` attributed to repayment entries | What is still owed. |
| Held | Sum of `funding_holds.amount_minor` where `status = 'OPEN'` | Amount reserved against a transfer and not yet captured or released. |
| Branch cap | `sub_agent_limits.cap_minor` | The credit the main agent gives that branch. The caps together cannot exceed prepaid plus approved credit. A missing row means the cap is not configured and the branch cannot spend. Zero is an intentional ceiling. The cap does not set money aside and does not raise prepaid or credit. |
| Operator cap | `operator_limits.cap_minor` | Optional tighter ceiling for one operator membership. A missing row means no individual cap. The branch cap and the facility still apply. Zero means that operator cannot spend. |

Available to spend is computed when a posting routine runs. Main available is prepaid plus approved credit, minus drawn credit, minus open holds. Branch headroom is the branch cap minus that branch's outstanding usage minus its open holds. A capped operator uses the same headroom formula. Outstanding usage is captured hold amounts minus repayment allocations attributed to those holds. The branch and the operator record the same spend; capture does not post a second debit for either of them. The caps together cannot exceed prepaid plus approved credit. Neither cap reserves a private pool. A spend succeeds only when that branch still has room and the remaining main-agent funding covers the amount due, including fees. Prepaid is consumed before credit is drawn. `docs/accounting.md` has the command examples.

Journal lines and open holds are the authoritative money facts. Approved credit and the two caps are authoritative policy limits. Prepaid, drawn credit, outstanding usage, held totals, and available-to-spend are projections. Do not store those projections as columns.

`completed_send_facts` is a reporting attribution of `record_payout` and `reverse_funding`. It keeps the originating branch, the sending membership, and the principal at that event. It is not a balance, a cap, or a funding hold. Dashboard totals read it. They do not replace `finance_snapshot`. The same migration grants `app_runtime` execute on `app.finance_usage` and `app.finance_holds` so branch and operator headroom can be read in one grouped query. Those two functions remain read-only.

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
- A branch cap and an operator cap do not create money. The branch caps together cannot exceed prepaid plus approved credit. The sum of branch usage still cannot exceed the main agent's remaining funding.
- Recording who served a transfer is an insert into `remittance_agent_participations`. It is not inferred from the customer or the branch.
- A profile read does not return a document object key. The HTTP API does not return one either. A platform administrator or an active platform compliance user can list a customer's document record through `app.platform_customer_documents`. That list uses a masked number and writes an audit row with empty metadata. It does not return the object key, file name, hash, bucket, or bytes. A file read still requires `DOCUMENT_REVIEWER` for that tenant, a clean scan, the final bucket, and a review that is not rejected. `app_runtime` can select the metadata table; that grant is not the file ACL. Document changes go through `app.document_*` functions. A trigger rejects a direct `app_runtime` insert or update.

## Roles

The migration creates `app_runtime` as `NOLOGIN`. The privileged user is granted that role `WITH INHERIT FALSE, SET TRUE`, so the API must `SET ROLE` and does not receive the privileges automatically. Grants cover `USAGE` on `app` and `SELECT`, `INSERT`, `UPDATE`, `DELETE` on its tables, then `REVOKE` write privileges on `app.platform_grants`. The financial migration also revokes insert, update, and delete on journal entries, journal lines, ledger accounts, funding holds, receipts, receipt allocations, funding facilities, branch caps, and operator caps. `app_runtime` executes the `app.finance_*` commands instead. Those functions are the only writers, and a trigger rejects updates and deletes of journal rows. `app.financial_adjustments` is selectable by `app_runtime` and is not writable by that role. `app.adjustment_propose` posts a prepaid deposit when a platform-finance user records it. `app.adjustment_approve` posts a repayment or reversal when the approver is a platform-finance user, including the proposer. `app.reconcile_books` and `app.monitoring_signals` report rows and do not post.

## Fresh ledger for testing

A platform administrator can empty the transaction tables from `/platform/database` without removing reference data. Transaction tables are the journal, transfers, holds, receipts, usage, compliance cases, destination-country reviews, quotes, provider events, idempotency keys, payout codes, intake sessions that can point at a transfer, and the audit rows of that activity. `country_catalog`, `city_catalog`, currencies, the company, agents, branches, users, grants, customer profiles, documents, fee and commission plans, forms, sending rules, destination country limits, sub-agent commission ceilings, branch commission assignments, funding facilities, caps, and ledger accounts stay. The reset truncates the transaction tables together. It does not cascade into a reference table, and it does not post a reversal. Prepaid and drawn credit become zero because those totals are journal lines. Approved credit and the caps remain. One audit row records the reset.

A platform administrator can open the create table script for the selected table on that same page. The script is the current definition: columns, defaults, primary key, unique constraints, checks, foreign keys, and indexes that are not already part of a constraint. It does not include rows. Opening it does not change the database.
