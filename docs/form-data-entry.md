# Form data entry

Each screen that saves entered data, and the `app` table that row is inserted into or updated. The web app does not open the database. The save goes to the API, and the API writes these tables.

Search boxes, filters, dashboards, quotes that only calculate, and print previews do not write a row. Those screens are listed at the end.

A password is stored in Supabase Auth (`auth.users`). It is not a column on `app_users`. Many saves also insert `app.audit_events`. That row records who acted. It is not the business record.

Money amounts are integer minor units. A branch cap, an operator cap, and an approved credit limit do not create a balance. Journal lines do. See `docs/accounting.md` and `docs/transfers.md`.

## Sign-in and account

| Screen | What is saved | Write |
| --- | --- | --- |
| `/login` sign-in | Username and password are checked with Supabase Auth | No `app` table. Auth returns a token |
| `/login` required password change | New password | Updates `auth.users` through `app.change_own_password`. No `app` profile row |
| Account menu, own sign-in | Username or password | Updates `auth.users` through `app.update_own_sign_in` |
| `/invitations/accept` | Chosen username and password for an invitation | Inserts `app_users` and `memberships` through `app.create_invited_account`. Updates `staff_invitations` to accepted |
| `/invitations/password` | New password from a reset link | Updates `auth.users` through `app.update_password_from_link` |

## Platform company, users, and menus

| Screen | What is saved | Write |
| --- | --- | --- |
| `/platform/company` | Legal name, trading name, registration, contact, address, timezone, default currency | Inserts `platform_companies` the first time. Later saves update that same row |
| `/platform/users` create | Username, password, display name | Inserts `auth.users`, `auth.identities`, `app_users`, and `platform_grants` through `app.provision_platform_user` |
| `/platform/users` edit sign-in | Username and password | Updates `auth.users` through `app.update_platform_sign_in` |
| `/platform/users` role | One platform role | Replaces that person's rows in `platform_grants` through `app.set_single_platform_role` |
| `/platform/role-menus` | Menus for one role | Deletes that role's rows in `role_menu_grants`, then inserts the chosen routes |

## Main agents and branches

| Screen | What is saved | Write |
| --- | --- | --- |
| `/platform/main-agents/new` | Tenant profile and the administrator username and temporary password | Inserts `main_agents`. `app.provision_main_agent_admin` inserts `auth.users`, `app_users`, a home `sub_agents` row, and `memberships` |
| `/platform/main-agents/[id]` profile | Name, legal fields, contact, address | Updates `main_agents` |
| `/platform/main-agents/[id]` activate or suspend | Status | Updates `main_agents.status` and the matching activation columns |
| `/platform/main-agents/[id]` temporary password | New temporary password, and a username when the administrator does not exist yet | Updates `auth.users`, or inserts the administrator the same way as a new main agent |
| `/platform/main-agents/[id]` delete | Removes an agent that has no transfer and no posted funding | Deletes that unused `main_agents` row through `app.delete_unused_main_agent` |
| `/platform/main-agents/[id]` funding panel, and `/desk/funding` credit | Approved credit for one currency | Updates `funding_facilities.approved_credit_minor`. This is a ceiling, not cash |
| `/desk/funding` prepaid deposit | Amount, currency, reference | Inserts `financial_adjustments`. A prepaid deposit posts in the same save: inserts `journal_entries` and `journal_lines` on the prepaid account. It does not wait for Financial controls |
| `/desk/controls` approve or reject | Decision on a repayment or reversal | Updates `financial_adjustments`. Approval posts `journal_entries` and `journal_lines`. Rejection does not post |
| `/desk/organization` | New main agent, home branch, and main administrator | Inserts `main_agents`, then `sub_agents`, `app_users`, and `memberships` |
| `/agent/sub-agents/new` | Branch code, name, and address | Inserts `sub_agents` |
| `/agent/sub-agents/[id]` profile | Branch name and address | Updates `sub_agents` |
| `/agent/sub-agents/[id]` activate or suspend | Status | Updates `sub_agents` |
| `/agent/sub-agents/[id]` spending limit | Branch cap | Inserts or updates `sub_agent_limits`. The cap does not reserve money |
| `/agent/exchange` | Exchange rate for the tenant currency | Updates `main_agents.exchange_rate_scaled` and inserts `audit_events` |
| `/agent/restricted-countries` | Destination country, USD amount per transaction, and optional monthly cap | Inserts or updates `destination_country_limits` and inserts `audit_events`. A blank monthly cap stores no monthly amount. Removing a country deletes that limit row. Neither amount reserves money |
| Agent import, preview then commit | Spreadsheet of main agents or branches | Preview inserts `agent_import_batches` and `agent_import_rows`. Commit inserts `main_agents` or `sub_agents`, plus `agent_legal_cases`, `organization_registrations`, and `audit_events`, and updates the import rows |

## Staff

| Screen | What is saved | Write |
| --- | --- | --- |
| `/agent/users` name and role | Display name and tenant role | Updates `memberships` and `app_users` |
| `/agent/users` password reset | Reset email | Inserts or updates `staff_invitations`. The new password is written later, on `/invitations/password` |
| `/agent/sub-agents/[id]` invitation | Invited branch administrator | Inserts `staff_invitations` |
| `/branch/users` create | Name, username, and password | Inserts `auth.users`, `app_users`, `memberships`, and a password link on `staff_invitations` through `app.create_branch_operator` |
| `/branch/users` rename | Display name | Updates `app_users` |
| `/branch/users` disable | Access off | Updates `memberships` and `app_users` access status |
| `/branch/users` WhatsApp update link | A new password link | Updates `staff_invitations` |
| `/branch/users/[membershipId]` operator cap | Optional cap, or removal of that cap | Inserts or updates `operator_limits`. Removal deletes that cap row. A missing cap is not zero |

## Legal profile, receipt issuer, and agent requirements

`/agent/legal-profile` and `/branch/legal-profile` use the same legal form.

| Screen | What is saved | Write |
| --- | --- | --- |
| Legal profile draft | Legal name, trading name, address, relationship | Inserts or updates the draft on `agent_legal_cases`. The approved name on `main_agents` or `sub_agents` stays until approval |
| Add registration | Authority, identifier, expiry | Inserts `organization_registrations` |
| Upload evidence | File for a required document | Inserts `agent_documents` and `agent_document_upload_grants`. The bytes go to the private bucket, not a table column |
| Submit or decide | Send for review, approve, or reject | Updates `agent_legal_cases`. Approval copies the approved fields onto `main_agents` or `sub_agents` and updates `organization_registrations`. Inserts `audit_events` |
| `/platform/settings/agent-requirements` | Checklist draft | Inserts `agent_requirement_versions` and `agent_requirement_items` |
| `/platform/settings/agent-requirements/[id]` publish | Publish that draft | Updates `agent_requirement_versions` and inserts `audit_events` |
| `/platform/settings/local-issuer` draft | Receipt fields and which outlet they apply to | Inserts `receipt_issuer_versions` through `app.receipt_issuer_draft` |
| `/platform/settings/local-issuer` publish | Publish that draft | Updates `receipt_issuer_versions` through `app.receipt_issuer_publish` |

## Fees, commission, countries, and purposes

| Screen | What is saved | Write |
| --- | --- | --- |
| `/platform/settings/fees` default rate | Percent draft | Inserts `fee_default_versions` and `audit_events` |
| Corridor rate | From country, to country, percent | Inserts `fee_corridor_versions` and `audit_events` |
| Promotion | Title, percent, window, corridors | Inserts `fee_promotions`. A promotion that names corridors also inserts `fee_promotion_corridors`. Inserts `audit_events` |
| Discount permission | Agent, corridor, threshold, percent, window | Inserts `fee_agent_grants` and `audit_events` |
| Publish any fee draft | Publish | Updates the status on that same fee table and inserts `audit_events`. The published row is not edited again |
| Commission draft | Share percentages | Inserts `commission_plan_versions` |
| Publish commission | Publish | Updates `commission_plan_versions` |
| `/platform/settings/sub-agent-commission` | Country and maximum percent | Inserts or updates `sub_agent_commission_ceilings` and inserts `audit_events`. Removing a country deletes that ceiling. The maximum does not pay anyone |
| Branch commission | Percent of the sending pool | Inserts or updates `sub_agent_commissions` and inserts `audit_events`. Clearing deletes that branch row. A percent above the country maximum is refused |
| Fee test and allocation preview | Sample amount | No table. The result is calculated and shown |
| `/platform/settings/countries` | Country code and name | Inserts `country_catalog` |
| `/platform/settings/cities` | Country, city, timezone | Inserts `city_catalog` |
| `/platform/settings/transfer-purposes` | Label for an existing purpose code | Updates `transfer_purposes` and inserts `audit_events` |
| `/platform/settings/sending-rules` draft | Country or region, single and monthly action, amounts, bands | Inserts `sending_rule_versions` and `sending_rule_excess_bands`, or updates the open draft and replaces its bands. Inserts `audit_events` |
| Delete a sending-rule draft | Remove the unpublished draft | Deletes that draft's `sending_rule_excess_bands` and `sending_rule_versions` row. A published rule is left in place |
| Publish a sending rule | Publish | Updates `sending_rule_versions` and inserts `audit_events` |
| `/platform/settings/payout-otp` | Payout code on or off | Updates the single `payout_desk_settings` row |

## Customer form builder

| Screen | What is saved | Write |
| --- | --- | --- |
| `/platform/settings/customer-forms` demonstration | Load the sample forms | Inserts `customer_form_versions`, `customer_form_fields`, `customer_form_document_requirements`, and `customer_form_countries` when that sample does not exist yet |
| `/platform/settings/customer-forms/[id]` save | Title, fields, documents, countries | Updates `customer_form_versions`. Replaces `customer_form_fields` and `customer_form_document_requirements`. Replaces `customer_form_countries` when the country list is saved |
| Revise a published form | Start the next version | Inserts a new `customer_form_versions` row and copies fields, documents, and countries. The published row stays |
| Publish | Publish a draft written by someone else | Updates `customer_form_versions` and inserts `audit_events` |

## Customer intake

Desk registration is `/desk/intake`. The send screen uses the same intake save when the receiver is new. The customer fills `/intake/open`.

| Action | What is saved | Write |
| --- | --- | --- |
| Start intake | Role, and the form version for the outlet country | Inserts `customer_intake_sessions` |
| Save answers | Names, mobile, and extra answers. A sender's country is the branch country, or the main agent's country when the branch has none | Updates `customer_intake_sessions`. Deletes and reinserts `customer_intake_answers` |
| Submit | Required answers and captured documents | Updates `customer_intake_sessions` to submitted. Still no customer row |
| Approve | Accept the submitted person | Inserts `customers` when this is a new person. Inserts `customer_mobile_assignments` when that number has no current owner. Updates `customer_intake_sessions` with the customer id. Inserts `audit_events`. A captured file is copied by `app.intake_attach_document` into `customer_documents`, and `intake_document_captures` is updated with that document id |
| Request correction or reject | Reason | Updates `customer_intake_sessions`. Rejection also sets `retain_until` on `intake_document_captures`. Inserts `audit_events` |
| WhatsApp or manual link | Link for the customer | Inserts `customer_intake_invitations` and updates `customer_intake_sessions` |
| `/intake/open` continue | Secret exchanged for a browser session | Inserts `customer_intake_browser_sessions`. Later saves update the same intake tables as the desk form |
| Document capture | Photo or file, then extracted fields | Inserts or updates `intake_document_captures`. Replaces `intake_extraction_fields`. Bytes stay in quarantine, not in a table column |
| `/desk/customers` serve | Purpose, mobile, and name, then a fake decision outside production | Inserts `customer_verification_sessions`. The decision updates that session and can insert `customers` |

Approving an intake does not copy earlier transfers or documents from another person. A phone number on the session does not attach a profile until approval.

## Customer profile, phone, limits, and documents

| Screen | What is saved | Write |
| --- | --- | --- |
| `/platform/customers` edit | Given name, middle name, family name, residence country | Updates `customers` and inserts `audit_events`. The file is not opened and not changed |
| `/desk/customers/[customerId]` add mobile | Number, and whether it is the active contact | Inserts `customer_mobile_assignments`. If it becomes the active contact, the previous active row on that customer is updated |
| End or switch a number | End ownership, or mark another open number active | Updates `customer_mobile_assignments`. Reassignment ends the old row and inserts a new row for the new owner |
| Propose a sending limit | Amounts and effective date | Inserts `customer_sending_limits` |
| Publish a sending limit | Publish a draft written by someone else | Updates `customer_sending_limits` and inserts `audit_events` |
| Upload a customer document | Type, country, expiry, file | Inserts `customer_documents` and `document_upload_grants`. The upload updates that document row when the bytes are stored and scanned. The file bytes are not a column |
| Replace a document | A new file for a customer who already has one | Inserts a new `customer_documents` row. The earlier row stays. The new row becomes the one active document only after the bytes are received, the scan is clean, and the file is in the final bucket |
| Review a document | Approve or reject | Updates `customer_documents`. A rejection removes that row from active and can restore the newest earlier clean document. Inserts `audit_events` |

`/desk/compliance/documents` uses the same document insert, upload, and review tables. Opening a customer profile does not grant the file.

## Send money

`/desk/transfers/new` is one transaction form. The pieces write different tables.

| Step | What is saved | Write |
| --- | --- | --- |
| New receiver | Name, mobile, destination country and city | Same intake tables as customer intake, then `customers` and `customer_mobile_assignments` on approval. If the mobile already has a current owner, that customer is used and the typed name is not saved over theirs |
| Fee quote | Principal for the outlet country and destination | Inserts `transfer_quotes`. A missing rate does not insert a zero fee |
| Sender-limit preview | Check before send | No table |
| Create the transfer | Sender, receiver, accepted quote, destination | Inserts `remittances`. Updates `transfer_quotes` with that transfer id. Inserts `transfer_commission_lines` for the expected shares. Destination country and city are stored on `remittances` |
| Purpose | Purpose code and explanation when required | Updates `remittances` |
| Review | Operator confirms the draft | Updates `remittances.reviewed_at`. No participation and no hold |
| Commit | Reserve the amount due, including the fee | Inserts `funding_holds` and a `SEND` row in `remittance_agent_participations`. Inserts `transfer_receipt_issues`. Updates `remittances`. This does not post the payout journal |
| Submit within the limit | Hand the transfer to payout | Updates `remittances`. Inserts `outbox_events`. Inserts `sender_usage_months` when needed and `sender_usage_entries`. Inserts `sender_limit_evaluations` |
| Submit over the limit | Operator confirms the review notice | Inserts `compliance_cases` and keeps the usage row. A hard block releases the hold and does not reserve the month. Updates `remittances` to pending compliance |
| Submit over a destination limit | Principal greater than the per-transaction amount, or this sender's reserved principal to that destination this month plus this transfer greater than the monthly cap | Inserts `destination_country_reviews` and updates `remittances` to pending compliance. The usage reservation stays. An equal amount does not insert a review. A send to another country does not count |
| `/agent/restricted-countries` decision | Approve or reject, with a reason | Updates `destination_country_reviews`. Approval can update `remittances` to payout pending when no other check is waiting. Rejection releases the open hold and the usage reservation once, and rejects an open compliance case for that transfer. The limit is not changed |
| Cancel before payout | Stop the transfer | Updates `remittances`. Releases `funding_holds` when one is open, and releases `sender_usage_entries` once when a reservation exists |
| Dispatch | Call the fake payout provider | Updates `outbox_events` and `remittances`. A provider result inserts `provider_events` |

The operator sees this transfer because of the participation row written at commit. A customer profile does not grant that view.

## Payout

`/desk/payout`. Looking up the transfer id does not write a row.

| Step | What is saved | Write |
| --- | --- | --- |
| Receiver document | Name printed on the document, type, country, expiry, file | The first collection inserts `customer_documents` and `document_upload_grants`, then updates the document when the bytes are stored. When that row becomes the customer's first active document, it updates the customer's given, middle, and family name. A receiver who already has a document on file does not get a new row, and the name is not changed. This does not insert participation and does not change the transfer receipt |
| Payout code, when the setting is on | Six-digit code for the receiver's current mobile | Inserts `payout_otp_challenges` with the hash only. A wrong or expired entry updates that challenge |
| Record payout | Confirm collection | Inserts a `PAYOUT` row in `remittance_agent_participations` and a payout `transfer_receipt_issues` row. Capture and payout post `journal_entries` and `journal_lines`, update `funding_holds`, update `remittances` to paid, and insert `completed_send_facts`. A second record is refused |

When the payout code setting is off, the transfer id is enough. No `payout_otp_challenges` row is required.

## Compliance

| Screen | What is saved | Write |
| --- | --- | --- |
| `/desk/compliance` decision | Approve, reject, or request information | Inserts `compliance_case_events` through `app.compliance_decide`. Approval can update `remittances` to payout pending. Rejection releases the open hold and the usage reservation once. The sending rule and the customer limit are not updated |
| `/desk/compliance/report` | Assign, start review, receive information, or decide | Inserts `compliance_case_events`. The report filters do not write |

## Screens that collect input and do not save a business row

| Screen | What the person types | Result |
| --- | --- | --- |
| `/login` until the password is accepted | Username and password | Auth check only |
| `/desk/transfers/unpaid`, journal, reconciliation, dashboards | Date or search | Read |
| `/platform/customers` and `/desk/compliance/documents` lookup | Name or mobile | Read, until Edit, Upload, or Review is used |
| `/platform/settings/fees` test and commission preview | Sample amount | Calculated. No fee or plan row |
| `/desk/transfers/new` limit check and fee display before the quote returns | Amount | No row until the quote or the transfer is saved |
| `/desk/payout` lookup | Transfer id | Read until the document, code, or payout is saved |
| `/platform/database` preview | Table name | The preview path does not change the database. Confirming a clear removes rows from the named table. Confirming a transaction reset removes rows from the transaction tables and leaves reference tables in place. That is not data entry |

## Tables that no form inserts by hand

These rows are written by the posting and transfer commands above, not by their own screen:

| Table | Written when |
| --- | --- |
| `ledger_accounts` | A funding command needs the prepaid, credit, or payout account for that tenant and currency |
| `journal_entries` and `journal_lines` | A prepaid deposit, an approved repayment or reversal, payout capture, payout, or a reversal |
| `receipts` and `receipt_allocations` | A repayment is attributed to drawn credit |
| `funding_holds` | Commit reserves a transfer. Cancel, reject, or a failed payout releases it. Payout captures it |
| `idempotency_requests` | A repeated save uses the same idempotency key |
| `completed_send_facts` | A payout is recorded or funding is reversed. This is a report fact, not a balance |
| `sender_usage_months` and `sender_usage_entries` | A transfer is submitted. Rejection, cancellation before payout, or confirmed non-payment releases the entry once |
| `sender_limit_evaluations` | A limit decision is stored and is not edited |
| `compliance_cases` and `compliance_case_events` | A threshold is exceeded, then each reviewer action appends an event |
| `outbox_events` and `provider_events` | Payout is submitted and the provider answers |
| `transfer_receipt_issues` | Commit stores the send receipt. Recording payout stores the payout receipt. Reprint reads that row |
