# Domain rules

These rules are binding for every later module. The tables that store them are specified in `docs/database.md`.

## 1. Main agent

A main agent is the tenant. It owns a prepaid balance and an approved credit facility for each currency. Other parties spend that funding. They do not receive a second pool of money.

## 2. Sub-agent

A sub-agent is a branch under exactly one main agent. The main agent gives that branch a spending limit from the prepaid balance plus the approved credit. The limits together cannot exceed that amount. A limit does not create money, reserve a private balance, or raise the prepaid balance or credit facility. The branch can send only up to the limit it was given. The amount due is the send amount plus the fee, and that total is what the limit covers.

## 3. Operator

An operator is an individual user working in one branch. An operator cap is optional. When it is set, it further limits what that person may spend. When it is not set, the branch cap and the main agent's funding still apply.

## 4. Customer

A customer is one person within a tenant. Sender and receiver are roles on a transfer, not separate customer profiles. The same customer may send one transfer and receive another.

## 5. Operator visibility

An operator sees the transfers they personally handled. They do not see every transfer in their branch, and they do not see every transfer for a customer they share with another operator. A payout operator may open one transfer when its id matches and the receiver's destination city and country are that operator's branch city and country, including when the branch belongs to another main agent. That lookup does not show the branch's other transfers.

## 6. Contact numbers

A customer may hold several mobile numbers and has at most one active contact number. A number may change owners. Changing the owner does not transfer the previous person's identity, documents, balances, or account access.

## 7. Customer documents

Customer documents are private. Permission to see a customer profile does not grant permission to open that customer's files. A document reviewer of that customer's main agent, or a platform compliance user, may open a file after the scan is clean and the file is in the final bucket. A platform administrator may see the record and does not receive the file. A customer has at most one active document. An update stores a new row and leaves the earlier row in place. The earlier row is no longer active. The new row becomes active only after its bytes are received, the scan is clean, and the file is in the final bucket. A rejected scan leaves the current active document in place. A rejected review removes that row from active and restores the newest earlier clean document that was not rejected, when one exists.

## 8. Starting scope

The first product slice uses:

- one configured currency
- branch limits that together cannot exceed the funding the main agent was given
- prepaid-first spending
- a fake payout provider

A branch limit is a share of the main agent's prepaid balance plus approved credit. The shares together cannot exceed that funding. A share does not set money aside. A spend succeeds only when that branch still has room in its share and the main agent's remaining funding can cover the amount due, including the fee.

Prepaid-first spending consumes the prepaid balance before it draws on the approved credit facility.

The fake payout provider stands in for a real payout network. It must not move money at a real institution.
