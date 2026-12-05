# Accounting

Money is posted by named commands. There is no endpoint that creates, edits, or deletes a journal line, a hold, a receipt, or a balance. Amounts are integer minor units. The enabled currency is USD, exponent 2, so $1.00 is `100`.

`app_runtime` cannot insert, update, or delete journal rows, ledger accounts, holds, receipts, allocations, facilities, or caps. It executes the `app.finance_*` functions. Those functions run as the migration owner and are the only writers. A journal row cannot be updated or deleted, including by the owner: a correction is a new entry.

Each command runs in one database transaction. That transaction locks in the order main agent, then branch, then operator, posts the journal or hold change, writes the audit row, and records the idempotency key. The same key with the same input returns the original result and does not post again. The same key with different input is rejected.

## Balances

These figures are computed. They are not stored as editable columns.

| Figure | Formula |
| --- | --- |
| Prepaid | Sum of `debit_minor - credit_minor` on the `PREPAID` account |
| Drawn credit | Sum of `debit_minor - credit_minor` on the `CREDIT_RECEIVABLE` account |
| Active holds | Sum of `funding_holds.amount_minor` where `status = 'OPEN'` |
| Main available | Prepaid + approved credit − drawn credit − active holds |
| Branch usage | Captured hold amounts for that branch, minus receipt allocations attributed to those holds |
| Branch headroom | Branch cap − branch usage − that branch's active holds |
| Operator usage | The same captured spend, limited to that operator's holds, minus allocations attributed to those holds |
| Operator headroom | Operator cap − operator usage − that operator's active holds |

A missing operator cap means the operator has no extra ceiling. The branch cap and the main-agent funding still apply. An operator cap of zero means that operator cannot spend. A missing branch cap means the branch is not configured and cannot spend. A branch cap of zero is an intentional ceiling of zero. The branch caps together cannot exceed prepaid plus approved credit. Sending 100 at 5% has an amount due of 105, and that total is what the branch limit and the main-agent funding must cover.

The branch and the operator record one spend. Capture does not post a second debit for the branch or the operator.

Approved credit is a policy ceiling. A top-up increases prepaid only. It does not reduce branch usage or operator usage.

## Who may call a command

| Command | Permitted actor | Rejected when |
| --- | --- | --- |
| Top up prepaid | Platform finance | The tenant is inactive, or the caller is anyone else |
| Set approved credit | Platform finance | The tenant is inactive, the caller is anyone else, or the new ceiling is below drawn credit or would leave active holds uncovered |
| Set a branch cap | Main admin of that tenant | The tenant or branch is inactive, the caller is anyone else, the new cap is below that branch's usage plus active holds, it is below an operator cap already set in the branch, or the branch caps together would exceed prepaid plus approved credit |
| Set an operator cap | Branch admin of that branch | The tenant, branch, or operator membership is inactive, the membership is not an operator, the caller is anyone else, the cap exceeds the branch cap, or the new cap is below that operator's usage plus active holds |
| Reserve | The active operator who is sending | Funding, branch headroom, or operator headroom cannot cover the full debit, including the fee |
| Capture | The operator who reserved | The hold is not open, or prepaid plus remaining credit cannot cover it |
| Release | The operator who reserved | The hold is not open |
| Record payout | The operator who captured | The hold is not captured. Payout does not restore headroom |
| Reverse | That operator before payout, or platform finance | The hold is not captured, or a repayment is already attributed to it |
| Repay | Platform finance | The receipt reference was already used, or the amount exceeds remaining drawn credit or that hold's remaining usage |

## Accounts and entries

`CLEARING` is the corridor account that lets every entry balance. It is not spendable. `FEE_INCOME` is not posted as a second funding movement: the fee is already inside the reserved debit.

| Entry | Lines |
| --- | --- |
| Top-up | Debit `PREPAID`, credit `CLEARING` |
| Capture, prepaid portion | Debit `CLEARING`, credit `PREPAID` |
| Capture, credit portion | Debit `CREDIT_RECEIVABLE`, credit `CLEARING` |
| Repayment | Debit `CLEARING`, credit `CREDIT_RECEIVABLE` |
| Reversal | The capture lines with debit and credit swapped |

A reservation inserts an `OPEN` hold for the remittance's `total_debit_minor` and does not post a journal. A release marks that hold `RELEASED` and does not post a journal. Nothing was moved. Capture changes the hold to `CAPTURED` and posts one journal. Reversal posts a new journal and then marks the hold `RELEASED`. The original lines stay in place.

## Reconciliation and manual adjustments

`app.reconcile_books` reads the ledger, holds, branch and operator exposure, receipts, and provider outcomes. It returns findings. It does not post, release, or submit. A balanced book has `findingCount` 0. An unresolved payout stays a finding only when money moved or the hold is no longer open; a timeout by itself stays on the monitoring queue.

A manual adjustment is a row in `app.financial_adjustments`. Platform finance records a prepaid deposit on Funding, and that request posts through `finance_top_up` once. The receipt stays on the row. Repeating the same request does not post again. A repayment or reversal stays proposed until a platform finance user approves it, including the proposer, and that approval calls the existing posting command once. Rejecting posts nothing. The direct top-up, repayment, and reversal routes still post immediately.

## Worked examples

### Top-up

Platform finance tops up $1,000.00 (`100000`).

```text
Dr PREPAID     100000
   Cr CLEARING          100000
```

Prepaid is $1,000.00. Approved credit is unchanged. No branch usage changes. A later top-up of $50.00 (`5000`) makes prepaid $1,050.00 and still leaves a captured branch usage where it was.

Retrying that command with the same idempotency key posts nothing more. Sending the same key with amount `7000` is rejected, and the original `100000` entry remains the only top-up.

### Reservation

The operator reserves a transfer whose source is $580.00 and whose fee is $20.00. The full debit is $600.00 (`60000`).

The command locks the main agent, then the branch, then the operator. It rejects the reserve unless main available, branch headroom, and operator headroom are each at least `60000`. The hold is `OPEN` for `60000`. Prepaid and drawn credit do not move. Headroom falls by `60000` because the hold is active. Releasing it marks the hold `RELEASED` and restores that headroom.

### Capture

Starting point: prepaid $1,000.00 (`100000`), approved credit $5,000.00 (`500000`), branch cap $2,000.00 (`200000`), operator cap $700.00 (`70000`). Capture of the $600.00 hold uses prepaid first. The remittance may be `DRAFT` or `PAYOUT_PENDING`; the hold must still be open. The transfer lifecycle captures once, on payout confirmation. `docs/transfers.md` lists that transition.

```text
Dr CLEARING     60000
   Cr PREPAID           60000
```

Drawn credit stays `0`. Prepaid is $400.00 (`40000`). The hold becomes `CAPTURED`, so it leaves the hold total and becomes usage of `60000` for both the branch and the operator.

- Main available = `40000 + 500000 − 0 − 0` = `540000`
- Branch headroom = `200000 − 60000 − 0` = `140000` ($1,400.00)
- Operator headroom = `70000 − 60000 − 0` = `10000` ($100.00)

A new reserve of $150.00 (`15000`) is rejected because operator headroom is only `10000`. Recording payout after this capture leaves both headroom figures unchanged.

### Capture that spans prepaid and credit

Prepaid is $100.00 (`10000`) and the debit is $250.00 (`25000`).

```text
Dr CLEARING             10000
   Cr PREPAID                   10000
Dr CREDIT_RECEIVABLE    15000
   Cr CLEARING                  15000
```

Prepaid is `0`. Drawn credit is `15000`. Usage is `25000` for the branch and the operator. Reversal posts the swapped lines:

```text
Dr PREPAID              10000
   Cr CLEARING                  10000
Dr CLEARING             15000
   Cr CREDIT_RECEIVABLE         15000
```

Prepaid is `10000` again. Drawn credit is `0`. Usage is `0`. The original capture lines are still on the books.

### Repayment

A captured draw of $400.00 (`40000`) is repaid with receipt reference `RCPT-1`.

```text
Dr CLEARING             40000
   Cr CREDIT_RECEIVABLE         40000
```

One allocation attributes `40000` to that hold. Drawn credit and that hold's usage both fall by `40000`, so branch and operator headroom rise by `40000`. A second command that uses `RCPT-1`, or that allocates more than the hold has left, is rejected. The receipt still has one allocation.

Prepaid does not increase. A top-up would not have cleared this usage either.

## Reconciliation

For one tenant and currency, the snapshot must match the journals and the hold rows:

- Prepaid equals the `PREPAID` lines.
- Drawn credit equals the `CREDIT_RECEIVABLE` lines.
- Active holds equal the `OPEN` hold amounts.
- Usage equals `CAPTURED` hold amounts minus allocations attributed to those holds.
- Main available and each headroom figure use the formulas above.
- Every journal entry has equal debits and credits.
