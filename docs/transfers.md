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
| `FAILED` | `FAILED` | The provider definitively rejected the payout before capture. The open hold was released |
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
| `DRAFT`, open hold | Submit | `PAYOUT_PENDING` / `SUBMITTED` | The operator who reserved | None. One outbox row and one stable provider key |
| `PAYOUT_PENDING` | Dispatch | same status | The operator who reserved | The provider is called only while the outbox row is `PENDING`. Accepted waits for a callback. Rejected is a definitive failure. Unknown sets `UNKNOWN` |
| `PAYOUT_PENDING` | Payout | same status, `PAYOUT` participation | An operator who is serving the receiver | None. Opening the payout screen does not write participation |
| `PAYOUT_PENDING`, open hold | Success callback | `PAID` / `CONFIRMED` | Signed provider callback | `finance_capture` once, then `finance_payout` once |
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

## Receipts and the outbox

The draft stores the sender and receiver names and the agreed source, fee, and total. Commit refreshes those names once, then they are frozen. A later change to the customer profile does not change the receipt. Amounts on the transfer cannot be edited.

The outbox has one `payout.submit` row per transfer. Its payload is the stable idempotency key, the amount, the currency, and the transfer reference. The provider key is `payout-` plus the transfer id with the dashes removed. Callbacks are HMAC-SHA256 over the canonical callback fields, using `PAYOUT_CALLBACK_SECRET`. The raw secret is not logged. Provider events are unique on `(provider, provider_event_id)`.

The reconciliation queue is every `PAYOUT_PENDING` transfer whose resolution is `SUBMITTED` or `UNKNOWN`. An operator sees the queue for transfers they sent. Platform finance sees the unresolved set. The queue does not include customer names or document numbers.
