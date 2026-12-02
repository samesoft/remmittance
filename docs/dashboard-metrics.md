# Dashboard metrics

These definitions are the reporting API. They do not create a second balance, a second cap, or a path that submits a transfer. Available funding still comes from `app.finance_snapshot`, `app.finance_usage`, and `app.finance_holds`. A later reserve still runs `app.finance_require_room`, and sender-limit enforcement still runs inside submission.

## Reporting calendar and currency

“Today” and “This month” are calendar periods in `main_agents.compliance_timezone`. That is the tenant calendar already used for the compliance month. The report does not use the browser timezone, a rolling 24-hour or 30-day window, the platform company timezone, `main_agents.timezone`, or `sub_agents.timezone`.

When `compliance_timezone` is null, or PostgreSQL does not accept it, the calendar is not configured. Period boundaries are null and send totals are omitted. They are not returned as zero.

The currency is the single enabled currency from `app.finance_enabled_currency`, read through `app.finance_snapshot`. Amounts are integer minor units encoded as strings. A fact in any other currency is left out of the totals. Currencies are not added together and are not converted.

Each response includes the timezone, whether it is configured, the currency, the inclusive period start and exclusive period end as timestamps, and the `asOf` timestamp of the read.

## Completed sends

The transfer lifecycle has no successful-send state that is separate from payout completion. `FUNDED` exists only inside the same transaction that records `PAID`. The metric label is **Completed sends**.

The authoritative event is the `record_payout` audit row written by `app.finance_payout` (`entity_type = remittance`). Its `recorded_at` is the timestamp. The amount is `remittances.source_amount_minor`, the principal, and does not include `fee_minor`.

A transfer counts only when that event exists. Drafts, a reviewed draft, `PENDING_COMPLIANCE`, `PAYOUT_PENDING`, `FAILED`, and a released hold do not count. `SEND` participation is inserted at reserve, before payout, so participation alone is not a completed send.

`PAYOUT` participation is the receiving operator. It is not a second send. One transfer counts once, for the sending operator and the originating branch.

Gross completed sends stay after a reversal. `app.finance_reverse` posts a new `REVERSAL` journal, writes `reverse_funding`, and sets the remittance to `CANCELLED`. The original `record_payout` row remains. Reversals are a separate total for the calendar period of `reverse_funding.recorded_at`, using the same principal. A reversal does not subtract from the gross figure.

## Historical attribution

`completed_send_facts` stores the originating branch and the sending membership at the success event. It stores principal and currency. It does not store a balance, a cap, or a customer. The capture trigger writes a fact when `finance_payout` or `finance_reverse` inserts the audit row. A direct `app_runtime` insert of `record_payout` or `reverse_funding` is rejected and does not create a fact. `app_runtime` can only select the fact table.

The existing participation foreign key updates `remittance_agent_participations.sub_agent_id` when that membership’s branch changes. The fact row does not. A later disablement or branch change leaves the completed send on the original operator and the originating branch. Reversals copy that same attribution.

The fact table is not spendable. Branch and operator usage still come from the funding holds.

## Available to send

This figure is capacity for the total debit, including fees. It is not a promise that a particular customer’s transfer will pass compliance. The response says so with `basis: "total_debit"` and `complianceIncluded: false`.

Main available is `finance_snapshot` for the tenant: prepaid plus approved credit, minus drawn credit, minus open holds. The main summary shows that pool. It is not the sum of branch rows. Two branches that share the pool may each show the same main available. The main summary still shows it once.

Branch capacity is the lesser of main available and remaining branch headroom (cap minus usage minus open holds). Operator capacity, when `operator_limits` has a row, is the lesser of that branch capacity and remaining operator headroom. A missing operator cap is not a second ceiling. The branch capacity applies.

Gates, in order:

| Condition | State | Amount | Reason |
| --- | --- | --- | --- |
| Membership is no longer on that branch | `inactive` | null | `transferred` |
| Operator membership or user is disabled | `disabled` | null | `disabled` |
| Main agent or branch is `SUSPENDED` | `suspended` | null | `suspended` |
| Main agent or branch is not active | `inactive` | null | `inactive` |
| Branch cap row is missing | `not_configured` | null | `not_configured` |
| Branch cap or operator cap is zero | `zero` | `"0"` | `zero_cap` |
| Computed room is zero | `zero` | `"0"` | the tighter of `main_funding`, `branch_headroom`, or `operator_headroom` |
| Computed room is positive | `available` | that room | the same tighter reason |

A missing cap is not configured. A zero cap or a pool that is used up is a true zero. Suspended, disabled, and inactive scopes do not show a spendable amount. Sibling rows that share a parent pool are not added together.

## Who can read which report

The API reads the selected membership again on the request. `x-membership-id` chooses one membership. Roles on other memberships are not combined. A role in the token is ignored.

| Permission | Roles on the selected membership | Response |
| --- | --- | --- |
| `dashboard.main_agent_report` | `MAIN_AGENT_ADMIN`, `MAIN_ADMIN` | Tenant summary and one row per sub-agent, including zero activity |
| `dashboard.branch_team_report` | `SUB_AGENT_ADMIN`, `BRANCH_ADMIN` | That branch only, plus one row per operator membership attributed to it |
| `dashboard.operator_report` | `OPERATOR` | That operator only. There is no peer table |

`PLATFORM_ADMIN`, `PLATFORM_FINANCE`, and `DOCUMENT_REVIEWER` do not receive these permissions from a platform grant or a document grant. An operator cannot request the branch team report. A branch admin cannot request another branch. A main-agent admin cannot request the branch team report through this permission.

These permissions do not grant raw transfer lookup, receipt access, customer search, or document access. Responses contain aggregate counts, principal totals, branch or operator labels, funding capacity, and the reporting calendar. They do not contain customer names, document numbers, document bytes, transfer references, or receipt links.

Lists are paginated. Aggregates are grouped in the database for the active tenant and membership. The browser does not receive the transactions. The route is `GET /dashboard` and does not post, reserve, or submit.

The main-agent response adds `pendingComplianceCount`: remittances in that tenant and the enabled currency whose status is `PENDING_COMPLIANCE`. The operator response adds `pendingReviewCount`: remittances with a `SEND` participation for that membership, in the enabled currency, with that same status. It also adds `openDraftId`, the latest `DRAFT` that user created in the tenant, or null. Those fields are counts and one id. They do not include customer names, references, or receipt links. A branch row includes `assignedCapMinor`, the branch cap for the enabled currency. A missing cap is null. The reporting object includes `currencyExponent` from that currency.
