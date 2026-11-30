# Permissions

Access is decided on the server from a verified Supabase Auth access token. The token's `sub` is the auth user id. The API loads `app_users` and that user's active memberships and platform grants. A role, tenant id, branch id, or operator id in the browser request is never proof of access.

A JWT claim named `role`, including `PLATFORM_FINANCE`, is ignored. Platform finance exists only as a row in `app.platform_grants`, and the API runtime role cannot insert that row.

A membership counts only while all of these are null: `app_users.disabled_at`, `memberships.deactivated_at`, `sub_agents.deactivated_at`, and `main_agents.deactivated_at`. Financial configuration is also refused when the target tenant, branch, or membership is inactive, even if the caller is platform finance.

Managing staff does not grant customer history. A transfer is visible only through `remittance_agent_participations` for an active operator membership of the signed-in user. Main admins and branch admins do not receive every transfer in the tenant or the branch. A `customerId` on the transfer request is refused. Document review is a separate membership and is not created when an administrator is created. A customer profile does not grant access to that customer's files. File bytes are returned only to a document reviewer of the same tenant, and only for a clean file in the final bucket that has not been rejected. The rules are in `docs/documents.md`.

An invite stores an auth user id and a membership. It does not create a Supabase Auth user and it does not store a password.

## Role and action matrix

| Action | Platform finance | Main admin | Branch admin | Operator | Document reviewer |
| --- | --- | --- | --- | --- | --- |
| Provision a main agent | Yes | No | No | No | No |
| Deactivate a main agent | Yes | No | No | No | No |
| Set approved credit | Yes, and only for an active tenant. A reduction below drawn credit, or one that would leave active holds uncovered, is rejected | No | No | No | No |
| Set a branch cap | No | Yes, for an active branch in the caller's tenant. A reduction below that branch's usage plus active holds, or below an operator cap in the branch, is rejected | No | No | No |
| Set an operator cap | No | No | Yes, for an active operator in the caller's branch. The cap cannot exceed the branch cap, and a reduction below that operator's usage plus active holds is rejected | No | No |
| Top up prepaid | Yes | No | No | No | No |
| Reserve, capture, release, or record payout | No | No | No | Yes, only the operator who owns that command's hold | No |
| Reverse a capture | Yes, including after payout | No | No | Yes, only their own capture, and only before payout | No |
| Attribute a repayment | Yes. The same receipt cannot be allocated twice | No | No | No | No |
| Create a branch | No | Yes, in the caller's tenant | No | No | No |
| Deactivate a branch | No | Yes, in the caller's tenant | No | No | No |
| Grant a branch administrator | No | Yes, in the caller's tenant | No | No | No |
| Deactivate a branch administrator | No | Yes, in the caller's tenant | No | No | No |
| Invite an operator | No | No | Yes, in the caller's branch | No | No |
| Deactivate an operator | No | No | Yes, in the caller's branch | No | No |
| Grant a document reviewer | No | Yes, as its own action | No | No | No |
| Grant platform finance | No | No | No | No | No |
| Read transfers the caller personally handled | No, unless that person also has an operator membership | Only their own participations | Only their own participations | Only their own participations | No |
| Read another operator's transfers by passing that operator's id | No | No | No | No | No |
| Read every transfer for a customer or a branch | No | No | No | No | No |
| Start a customer verification session | No | No | No | Yes, without listing the tenant directory | No |
| Approve a session with the fake verifier | No | No | No | Only outside production, and only when `CUSTOMER_VERIFIER=fake` | No |
| Add, verify, switch, end, or reassign a mobile number | No | No | No | Yes, for a customer this operator is serving | No |
| Read a customer profile | No | No | No | Only after an approved session or a handled transfer for that person | No |
| Upload a customer document | No | No | No | Yes, for a customer this operator is serving. The grant lasts two minutes and one object key | No |
| Read masked document metadata | No | No | No | Yes, for a customer this operator is serving. The number is masked | Yes, for a customer in the reviewer's tenant. The response adds byte size and content type |
| Read a customer file | No | No | No | No | Yes, for a clean final file in the reviewer's tenant that has not been rejected. Each request is checked again |
| Review a customer document | No | No | No | No | Yes, after the file is clean and in the final bucket |
| Replace a customer document | No | No | No | Yes, for a customer this operator is serving. The previous version stays | No |
| Draft, review, or read a transfer draft | No | No | No | Yes, for a sender this operator is serving. A draft is not transfer history | No |
| Commit, submit, or dispatch a transfer | No | No | No | Yes, the operator who owns that draft and its hold | No |
| Open a payout screen | No | No | No | Yes, for a receiver this operator is serving. Opening it does not record participation | No |
| Perform the receiving payout | No | No | No | Yes, for a receiver this operator is serving. This records `PAYOUT` participation | No |
| Read the reconciliation queue | Yes, unresolved submissions only | No | No | Only transfers this operator sent that are still unresolved | No |
| Read book reconciliation and monitoring signals | Yes. The result has no customer names or document numbers | No | No | No | No |
| Propose a manual adjustment | Yes. The proposal does not post | No | No | No | No |
| Approve a manual adjustment | Yes, and only when a different platform-finance user proposed it | No | No | No | No |
| Reject a manual adjustment | Yes | No | No | No | No |
| Read that customer's transfer history, totals, search, export, or receipt | No | No | No | Only the transfers this operator handled for that person | No |
| Claim a transfer by inserting a participation | No | No | No | No | No |

Approved credit and caps are configuration. Writing them does not post journal lines and does not create money. Top-up, capture, repayment, and reversal post balanced journal entries. Reservation and release change a hold and do not post a journal. The worked examples are in `docs/accounting.md`. There is no route for generic journal or balance edits.

A successful payout does not restore branch or operator headroom. An attributed repayment or a valid reversal does. A prepaid top-up does not reduce a branch's usage.
