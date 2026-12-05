# Security test matrix

This matrix is the expected authorization for the routes that exist in `apps/api/src`. A row marked **NOT IMPLEMENTED** is a missing control. A security test must fail on that row. It must not be rewritten into a pass.

Tenant scope means the caller's active membership or platform grant is for that main agent. Operator scope means the caller personally handled the transfer, or is serving that customer through an approved verification session. Another operator in the same branch is still outside operator scope.

Denial must leave the related rows unchanged. Each automated denial has an authorized call that does change the intended row.

## Identity

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `GET /health/live`, `GET /health/ready` | Unauthenticated | None | None | None. These return no customer or money data |
| `GET /me` | Any active app user | Own memberships only | Own memberships only | `401` without a verified token. `403` for an unknown, disabled, or inactive user. A `customerId` query is `403` |
| `POST /platform-grants` | Nobody | None | None | `403` for every authenticated caller. A JWT `role` claim does not insert a grant |

## Staff and limits

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `POST /main-agents`, `POST /main-agents/:id/deactivation` | Platform finance | The target tenant | None | `403` for main admin, branch admin, operator, reviewer |
| `PUT /main-agents/:id/funding-facility` | Platform finance | The target tenant, and it must be active | None | `403` otherwise. This sets a credit limit and does not post a journal |
| `POST /main-agents/:id/top-ups` | Platform finance. Recording the deposit posts. A second approver is not required | The target tenant | None | `403` for anyone else. The same idempotency key does not post again |
| `POST /remittances/:id/repayments` | Expected: a different platform-finance user approves a proposal first | The remittance tenant | None | **NOT IMPLEMENTED** as an approval control. The route posts immediately |
| `POST /remittances/:id/reversal` | Platform finance after payout, or the hold owner before payout | The remittance tenant | The hold owner before payout | Operator after payout is `403` and posts nothing. A direct reversal by platform finance posts immediately. The proposal path for a reversal still waits for approval |
| `PUT /sub-agents/:id/limit` | Main admin | The caller's tenant | None | `403` for branch admin and operator |
| `PUT /memberships/:id/operator-limit` | Branch admin | The caller's branch | The target operator in that branch | `403` for main admin and operator |
| `POST /branches`, branch deactivation, branch administrators | Main admin | The caller's tenant | None | `403` outside that tenant |
| `POST /operators`, operator deactivation | Branch admin | The caller's branch | None | `403` outside that branch |
| `POST /document-reviewers` | Main admin | The caller's tenant | None | `403` for a branch admin. The grant is not implied by another role |

## Customers, history, and export

There is no separate export product. `GET /customers/:id/transfers?format=csv` is the export. It uses the same visibility filter as the JSON list, the totals, the search, and the receipt.

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `POST /customer-verification-sessions` | Operator | The caller's tenant | The caller's single operator membership | `403` for other roles. The fake decision is refused in production |
| `POST /customers/:id/mobile-numbers` and verification, active, end | Operator serving that customer | The customer tenant | That operator | `403` or `404` for another operator. The body cannot set `customerId` or `assignedAt` |
| `POST /customers/:id/mobile-numbers/reassign` | Operator serving the destination customer in the path | The destination tenant | That operator | The number moves. The previous customer's profile, documents, balances, and history stay. The new holder receives `404` for the previous customer |
| `GET /customers/:id` | Operator serving that customer, or who handled a qualifying transfer | The customer tenant | That operator | `404` for another operator, another branch, and another tenant |
| `GET /customers/:id/transfers`, `?format=csv` | Same operator scope | The customer tenant | Only transfers that operator handled for that person | `404` when the operator cannot see the customer. The other operator's reference, amount, and name are absent |
| `GET /customers/:id/transfers/:remittanceId`, `GET /transfers/:remittanceId` | The operator who handled that transfer for that person | The remittance tenant | That participation | `404` for the other operator, including a same-branch operator who knows the UUID |
| `GET /me/transfers` | The signed-in user | Own memberships | Own participations only | `403` for another operator id, another membership id, or a `customerId` filter |

A customer-wide book, a branch-wide book, and `POST /remittance-agent-participations` are **NOT IMPLEMENTED**. They must not be added as a convenience during a test.

## Transfers and provider events

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `POST /transfers`, review, commit, cancel, submit | The operator serving the sender and owning the draft | The sender tenant | That operator | `404` for another operator. Opening a draft does not insert participation |
| `POST /transfers/:id/dispatch` | The sending operator | That transfer | That operator | A second dispatch does not submit again. A scripted unknown leaves the hold open |
| `GET /transfers/:id/payout` | Operator serving the receiver | The receiver tenant | None until perform | Preview inserts no participation |
| `POST /transfers/:id/payout` | Operator serving the receiver | The receiver tenant | Records `PAYOUT` only | It does not capture funds |
| `POST /remittances/:id/reservation`, capture, release, payout | The operator who owns the hold, through the lifecycle commands | The remittance tenant | That hold owner | Direct reservation of an unreviewed draft remains for the older posting tests. Commit is the reviewed path |
| `GET /reconciliation/transfers` | Platform finance for every unresolved submission, or the sending operator for their own | The caller | The sending operator when the caller is an operator | No customer names or document numbers |
| `POST /provider-callbacks/fake-payout` | The callback signature | The transfer identified by the idempotency key | None | Bad signature `401`. Wrong amount applies nothing and inserts nothing. The same provider event id does not capture again |

A live payout provider is **NOT IMPLEMENTED**. Tests use the in-process scripted provider. A timeout is `UNKNOWN` and must not release the hold or create a second outbox.

## Documents

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `POST /customers/:id/documents`, replacement | Operator serving the customer | The customer tenant | That operator | `404` for another operator. The response has no object key, bucket, or full document number |
| `PUT /document-uploads` | The operator who created the grant, plus the one-time token | That grant | That operator | Expired, reused, or wrong-actor grants are `404` |
| `GET /customers/:id/documents` | Serving operator, masked, or a reviewer of the tenant | The customer tenant | Serving operator, or any reviewer of the tenant for metadata | Another tenant is `404` |
| `GET /customers/:id/documents/:id/file` | Document reviewer of the tenant, clean scan, final bucket, review not rejected | The document tenant | Reviewer role, not the serving operator | Anonymous `401`. Operator, other tenant, pending scan, rejected scan, and rejected review are `404`. `Cache-Control: no-store` |
| `POST .../review` | Document reviewer after a clean final file | The document tenant | Reviewer | Operator `404`. A rejected or pending scan is `409` |
| `POST .../scan` | The server scanner | The document tenant | None | An unavailable scanner leaves the file quarantined and unreadable |

Direct Storage reads of `customer-documents-quarantine` and `customer-documents-final` are denied for anonymous callers and the local anon key. `storage.denyDirect` is not this test. The specimen is uploaded only to `127.0.0.1` or `localhost`. A missing Storage API fails the test.

Private history, export, and receipt responses are also expected to send `Cache-Control: no-store`. The file route does. The customer JSON and CSV routes do not. That header is **NOT IMPLEMENTED** on those customer routes.

## Reconciliation and maker-checker

| Path | Authorized | Tenant | Operator | Denial |
| --- | --- | --- | --- | --- |
| `GET /reconciliation/books`, `GET /monitoring/signals` | Platform finance | All tenants the platform can read | None | Operator `403`. No customer names or document numbers |
| `POST /adjustments` | Platform finance | The body tenant | None | Operator `403`. A prepaid deposit posts when recorded. A repayment or reversal does not post until approved |
| `POST /adjustments/:id/approval` | A platform-finance user, including the proposer | The adjustment tenant | None | Approval posts once. A second approval does not post again |
| `POST /adjustments/:id/rejection` | Platform finance, including the proposer | The adjustment tenant | None | A posted adjustment is not rejected into a second posting |

Book repair, paging, sanctions screening, a retention job, and a second currency are **NOT IMPLEMENTED**.

## Disabled memberships

A disabled app user, a deactivated membership, a deactivated branch, or a deactivated tenant receives `403` or `inactive` on financial and customer commands. The command inserts no participation, hold, journal, or document.

## Fixtures

Security fixtures use the `51111111` prefix in `apps/api/src/security/fixtures.ts`. Amina and Bashir share a branch. Cara is another branch. Dana is another tenant. Daniel is an operator who can acquire a number. One operator is disabled. Main admin, branch admin, two reviewers, and two platform-finance users are separate people. Maria, Nora, and a foreign customer are fictional. The specimen file is a short PNG and the specimen number `AB12CD5678` is not a real document number.
