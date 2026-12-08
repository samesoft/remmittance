-- A payout receipt stays on the transfer's main agent and may name the paying
-- branch even when that branch belongs to another main agent. The previous
-- outlet key required the branch and the transfer to share one main agent,
-- so recording that payout failed.

ALTER TABLE "app"."transfer_receipt_issues"
  DROP CONSTRAINT "transfer_receipt_issues_outlet_fkey";

ALTER TABLE "app"."transfer_receipt_issues"
  ADD CONSTRAINT "transfer_receipt_issues_outlet_fkey"
  FOREIGN KEY ("outlet_sub_agent_id")
  REFERENCES "app"."sub_agents" ("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
