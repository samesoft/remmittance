export const transactionResetConfirm = "RESET TRANSACTIONS";

// Activity a fresh test removes. Reference data is every other application table.
// packages/db/prisma/migrations/20261209020000_reset_transaction_tables keeps the same names.
export const transactionTableNames = [
  "audit_events",
  "compliance_case_events",
  "compliance_cases",
  "completed_send_facts",
  "customer_intake_answers",
  "customer_intake_browser_sessions",
  "customer_intake_invitations",
  "customer_intake_sessions",
  "destination_country_reviews",
  "financial_adjustments",
  "funding_holds",
  "idempotency_requests",
  "intake_document_captures",
  "intake_extraction_fields",
  "journal_entries",
  "journal_lines",
  "outbox_events",
  "payout_otp_challenges",
  "provider_events",
  "receipt_allocations",
  "receipts",
  "remittance_agent_participations",
  "remittances",
  "sender_limit_evaluations",
  "sender_usage_entries",
  "sender_usage_months",
  "transfer_commission_lines",
  "transfer_quotes",
  "transfer_receipt_issues",
] as const;

const transactionTables = new Set<string>(transactionTableNames);

export type TableKind = "transaction" | "reference";

export function tableKind(name: string): TableKind {
  return transactionTables.has(name) ? "transaction" : "reference";
}
