# Transfer lifecycle

A transfer is one remittance. Amounts are integer minor units of the enabled currency. The sender and the receiver are customers in the same tenant. This document is the state machine. `docs/accounting.md` is the money movement underneath it.

The fake payout provider does not call a bank. `PAYOUT_PROVIDER=fake` is refused when `NODE_ENV` is `production`.

## States

| Status | Provider resolution | Meaning |
| --- | --- | --- |
| `DRAFT` | `NONE` | Agreed parties and amounts exist. No operator has committed the transfer |
| `DRAFT` | `NONE`, `reviewed_at` set | A serving sender's operator has reviewed it. Still no participation and no hold |
| `DRAFT` | `NONE`, open hold | The sending operator committed it. Funds are reserved. `SEND` participation exists |
| `PAYOUT_PENDING` | `SUBMITTED` | One payout submission is in the outbox or already handed to the provider. The hold stays open |
| `PAYOUT_PENDING` | `UNKNOWN` | The provider attempt timed out or never answered. The hold stays open. It is not a failure |
| `FUNDED` | `CONFIRMED` | The success callback captured the open hold. This is brief: the same transaction then records payout |
| `PAID` | `CONFIRMED` | Payout is recorded. Headroom is not restored |
| `CANCELLED` | `NONE` | Cancelled before submission. An open hold was released. No journal |
| `PENDING_COMPLIANCE` | `NONE` | A sender limit was exceeded, or the destination principal is above that country's per-transaction amount, or that sender's month to that destination is above the monthly cap. The operator sees the review notice. A compliance reviewer sees a sender-limit case. A main-agent administrator sees a destination-limit review. The receiver cannot collect |
| `FAILED` | `FAILED` | The provider definitively rejected the payout before capture. The open hold and the usage reservation were released |
| `CANCELLED` | `CONFIRMED` or later | A controlled reversal after capture. A reversal journal restores the original prepaid and credit split |

`FUNDED` is the captured state from the funding engine. The lifecycle enters it only from a confirmed payout, in the same transaction that records `PAID`.

## Allowed transitions

| From | Command | To | Who | Money |
| --- | --- | --- | --- | --- |
| none | Draft | `DRAFT` | An operator who is serving the sender | None. Names and amounts are stored on the transfer |
| `DRAFT`, no hold | Review | `DRAFT` with `reviewed_at` | That draft's operator, still serving the sender | None. No participation |
| `DRAFT`, reviewed, no hold | Commit | `DRAFT` with an open hold | That operator | `finance_reserve`. Inserts `SEND` participation |
| `DRAFT`, no hold | Cancel | `CANCELLED` | That operator | None |
| `DRAFT`, open hold, not submitted | Cancel | `CANCELLED` | The operator who reserved | `finance_release`. One hold released |
| `DRAFT`, open hold | Submit, within the effective sender limits | `PAYOUT_PENDING` / `SUBMITTED` | The operator who reserved | None. One outbox row and one stable provider key. The principal is reserved once against that sender's calendar month |
| `DRAFT`, open hold | Submit, over a single or monthly sender limit, after the operator confirms review | `PENDING_COMPLIANCE` | The operator who reserved | No payout instruction, no cash collection, and no ready-to-collect notice. One compliance case holds every trigger. The usage reservation stays. A hard block cancels the open hold and does not reserve the month |
| `DRAFT`, open hold | Submit, destination principal greater than that country's per-transaction amount, or that sender's month to that destination greater than the monthly cap | `PENDING_COMPLIANCE` | The operator who reserved | No payout. One destination-country review. The usage reservation stays. An equal amount does not wait. A send to another country is outside the rule. The amounts do not create money |
| `PENDING_COMPLIANCE`, destination review pending | Approve | `PAYOUT_PENDING` when every other release check passes, otherwise stays `PENDING_COMPLIANCE` | A main-agent administrator of that tenant, other than the person who sent it | Approval does not raise the limit and is not payment. The main agent sees only this waiting review |
| `PENDING_COMPLIANCE`, destination review pending | Reject | `CANCELLED` | That same main-agent administrator | The open hold and the usage reservation are released once. An open compliance case for that transfer is rejected with the same reason |
| `PENDING_COMPLIANCE` | Cancel | `CANCELLED` | The operator who reserved | The open hold and the usage reservation are released once |
| `PENDING_COMPLIANCE` | Request information | `PENDING_COMPLIANCE` | A compliance reviewer who is not required to be a different operator | No payout. The usage reservation and the open hold stay. The case records the request |
| `PENDING_COMPLIANCE` | Reject | `CANCELLED` | A compliance reviewer | The open hold and the usage reservation are released once. A second rejection does not release them again |
| `PENDING_COMPLIANCE` | Approve, funding still available, terms unchanged | `PAYOUT_PENDING` / `SUBMITTED` | A compliance reviewer other than the submitting operator | One payout instruction. The usage reservation stays. The regional rule and any individual limit stay unchanged. Approval is not payment |
| `PENDING_COMPLIANCE` | Approve, funding unavailable | `PENDING_COMPLIANCE` | A compliance reviewer other than the submitting operator | No payout. The case is approved and the screen says “Compliance approved — awaiting funding” |
| `PAYOUT_PENDING` | Dispatch | same status | The operator who reserved | The provider is called only while the outbox row is `PENDING`. Accepted waits for a callback. Rejected is a definitive failure. Unknown sets `UNKNOWN` |
| `PAYOUT_PENDING` | Payout | `PAID` / `CONFIRMED`, one `PAYOUT` participation | An operator whose branch city and country match the receiver, including a branch of another main agent, or an operator who is serving the receiver | `finance_capture` once, then `finance_payout` once. That is the journal. A second record is refused. The first collection requires the document the receiver presents. A receiver who already has a document on file does not present a new one, and their name is not changed. Opening the payout screen does not write participation, store a document, or post the journal |
| `PAYOUT_PENDING`, open hold | Success callback, payout not yet recorded | `PAID` / `CONFIRMED` | Signed provider callback | `finance_capture` once, then `finance_payout` once. A callback after the desk has posted the journal writes nothing more |
| `PAYOUT_PENDING` | Unknown callback or dispatch timeout | `PAYOUT_PENDING` / `UNKNOWN` | Provider | None. No second submission |
| `PAYOUT_PENDING`, open hold | Failure callback or rejected dispatch | `FAILED` | Provider | One release. No capture |
| `PAID` or `FUNDED`, captured hold | Reverse | `CANCELLED` | The reserving operator before `PAID`, or platform finance after payout | One reversal journal. Refused when a repayment is already attributed |

Anything else is rejected. A second submit finds the existing outbox row. A second callback with the same provider event id writes nothing more. A success after `UNKNOWN` captures once. An invalid signature, an unknown provider key, or an amount that is not the reserved debit changes no row.

## What does not grant history

Customer history is still the participation rule in `docs/database.md`. These actions do not insert participation:

- creating, reading, or reviewing a draft
- searching a transfer reference
- opening the payout screen

`SEND` participation is inserted only when the sending operator commits. `PAYOUT` participation is inserted only when a payout operator performs the receiving workflow. A callback does not invent that participation. The reserving operator remains the actor for capture, release, and the funding engine's payout record.

The sending operator cannot open the receiver's document. The payout operator may record that customer document for the transfer they can pay, including the name printed on it. That upload does not insert participation. The first collection requires that file. When the scan is clean and this is the customer's first active document, the printed given name, middle name, and family name replace the customer record. A legal name with no space is not copied. A later payout for a receiver who already has a document on file does not store another file and does not change the name. The payout operator does not receive the file bytes. A later change to the document outside payout is still a new row, and the previous row stays. The send desk may learn that an active document exists. It does not receive the file or the document number.

## Receipts and the outbox

The desk starts with one sender search by the current mobile or customer reference. Submit checks the sending limit, stores the purpose, reserves the amount due, and sends the transfer in that same step. The screen stays open and does not ask for another confirmation. A finished transfer is no longer a draft. If the attempt cannot be finished, that draft is cancelled. A missing purpose is refused with that reason. Entering the current mobile lets that operator serve the current holder in their own main agent. A customer reference still opens only a customer this operator is already serving. A mobile match is the current number holder and is not proof of identity. After an authorized sender is chosen, it lists receivers from transfers that operator personally sent for that sender. The list is loaded from the operator-scoped receiver endpoint. A missing sender goes to registration and returns to the same transfer. A new receiver is entered on the send screen, and sending registers that person in the same action. If that mobile already has a current owner in this tenant, the transfer uses that customer. The spelling typed on the send screen does not replace their name, and it does not replace a document already on file. A mobile that has changed owners does not carry the previous person's name or document. That entry starts with country, city, and mobile, and does not ask for employment. The form stays closed when this desk has no available credit to send. The receiver's country is one listed in the country table, and the city is one listed for that country. The transfer records that country and city. The operator does not type a customer id. The draft still stores the system ids after that lookup. The fee comes from a server quote for the outlet's operating country, the payout destination, and the principal. The amount due is the principal plus that fee, so 100 at 5% is an amount due of 105. A missing approved rate or commission plan is not a fee of zero, and the desk does not submit until that quote is accepted. The accepted fee, rule versions, and commission split stay on the transfer. A later rate or plan change does not rewrite them or an issued receipt. Sender limits compare the principal, not principal plus fee. The paying agent's share stays expected until a confirmed payout by the agent that performed it, and a duplicate callback does not earn it again.

The draft stores the sender and receiver names and the agreed source, fee, and total. Commit refreshes those names once, then they are frozen. A later change to the customer profile does not change the receipt. Amounts on the transfer cannot be edited.

A send receipt is resolved from the sending outlet's published issuer template, or from the published default for all agents when that outlet has none. A payout receipt is resolved the same way. The default uses each agent's own approved legal name. Commit stores that display snapshot and template version before funds are reserved. Recording a payout stores the payout snapshot before the payout participation is written. The paying branch may belong to another main agent. The receipt stays on the transfer and names that branch. Print and PDF both read that stored snapshot. A later change to an approved name, address, or registration does not rewrite it. A missing template and a missing default return `issuer_setup_required` and do not substitute the platform company.

The outbox has one `payout.submit` row per transfer. Its payload is the stable idempotency key, the amount, the currency, and the transfer reference. The provider key is `payout-` plus the transfer id with the dashes removed. Callbacks are HMAC-SHA256 over the canonical callback fields, using `PAYOUT_CALLBACK_SECRET`. The raw secret is not logged. Provider events are unique on `(provider, provider_event_id)`.

The reconciliation queue is every `PAYOUT_PENDING` transfer whose resolution is `SUBMITTED` or `UNKNOWN`. An operator sees the queue for transfers they sent. Platform finance sees the unresolved set. The queue does not include customer names or document numbers.
