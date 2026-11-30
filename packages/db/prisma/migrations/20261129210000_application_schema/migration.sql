-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "app";

-- CreateEnum
CREATE TYPE "app"."membership_role" AS ENUM ('MAIN_ADMIN', 'BRANCH_ADMIN', 'OPERATOR', 'DOCUMENT_REVIEWER');

-- CreateEnum
CREATE TYPE "app"."platform_role" AS ENUM ('PLATFORM_FINANCE');

-- CreateEnum
CREATE TYPE "app"."document_type" AS ENUM ('PASSPORT', 'NATIONAL_ID', 'RESIDENCE_PERMIT', 'OTHER');

-- CreateEnum
CREATE TYPE "app"."scan_status" AS ENUM ('PENDING', 'CLEAN', 'REJECTED');

-- CreateEnum
CREATE TYPE "app"."review_status" AS ENUM ('UNREVIEWED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "app"."ledger_account_kind" AS ENUM ('PREPAID', 'CREDIT_RECEIVABLE', 'FEE_INCOME');

-- CreateEnum
CREATE TYPE "app"."journal_entry_kind" AS ENUM ('PREPAID_TOPUP', 'TRANSFER_DEBIT', 'CREDIT_DRAW', 'CREDIT_REPAYMENT', 'HOLD_PLACE', 'HOLD_RELEASE', 'FEE');

-- CreateEnum
CREATE TYPE "app"."hold_status" AS ENUM ('OPEN', 'CAPTURED', 'RELEASED');

-- CreateEnum
CREATE TYPE "app"."remittance_status" AS ENUM ('DRAFT', 'FUNDED', 'PAYOUT_PENDING', 'PAID', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "app"."participation_side" AS ENUM ('SEND', 'PAYOUT');

-- CreateEnum
CREATE TYPE "app"."outbox_status" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "app"."provider_code" AS ENUM ('FAKE_PAYOUT');

-- CreateTable
CREATE TABLE "app"."currencies" (
    "code" CHAR(3) NOT NULL,
    "minor_unit_exponent" SMALLINT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL,

    CONSTRAINT "currencies_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "app"."main_agents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "main_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."sub_agents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sub_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."app_users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "auth_user_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "sub_agent_id" UUID NOT NULL,
    "app_user_id" UUID NOT NULL,
    "role" "app"."membership_role" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."platform_grants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "app_user_id" UUID NOT NULL,
    "role" "app"."platform_role" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "customer_reference" TEXT NOT NULL,
    "given_name" TEXT NOT NULL,
    "family_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."customer_mobile_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "e164" TEXT NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "is_active_contact" BOOLEAN NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "actor_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_mobile_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."customer_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "document_type" "app"."document_type" NOT NULL,
    "issuing_country" CHAR(2) NOT NULL,
    "issue_date" DATE,
    "expiry_date" DATE,
    "object_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "sha256" CHAR(64),
    "scan_status" "app"."scan_status" NOT NULL,
    "review_status" "app"."review_status" NOT NULL,
    "previous_document_id" UUID,
    "actor_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."funding_facilities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "approved_credit_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "funding_facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."sub_agent_limits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "sub_agent_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "cap_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sub_agent_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."operator_limits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "sub_agent_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "cap_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."funding_holds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "remittance_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "status" "app"."hold_status" NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL,
    "released_at" TIMESTAMPTZ(6),

    CONSTRAINT "funding_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ledger_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "kind" "app"."ledger_account_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."journal_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "kind" "app"."journal_entry_kind" NOT NULL,
    "remittance_id" UUID,
    "receipt_id" UUID,
    "posted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."journal_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "journal_entry_id" UUID NOT NULL,
    "main_agent_id" UUID NOT NULL,
    "ledger_account_id" UUID NOT NULL,
    "debit_minor" BIGINT NOT NULL,
    "credit_minor" BIGINT NOT NULL,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."receipt_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipt_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."remittances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "transfer_reference" TEXT NOT NULL,
    "sender_customer_id" UUID NOT NULL,
    "receiver_customer_id" UUID NOT NULL,
    "source_amount_minor" BIGINT NOT NULL,
    "fee_minor" BIGINT NOT NULL,
    "total_debit_minor" BIGINT NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "status" "app"."remittance_status" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "remittances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."remittance_agent_participations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "remittance_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "sub_agent_id" UUID NOT NULL,
    "side" "app"."participation_side" NOT NULL,
    "served_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "remittance_agent_participations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."idempotency_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."outbox_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "app"."outbox_status" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."provider_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "remittance_id" UUID,
    "provider" "app"."provider_code" NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "provider_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "metadata" JSONB NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "currencies_one_enabled" ON "app"."currencies"("is_enabled") WHERE (is_enabled);

-- CreateIndex
CREATE UNIQUE INDEX "main_agents_code_key" ON "app"."main_agents"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sub_agents_id_main_agent_id_key" ON "app"."sub_agents"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "sub_agents_main_agent_id_code_key" ON "app"."sub_agents"("main_agent_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "app_users_auth_user_id_key" ON "app"."app_users"("auth_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_id_main_agent_id_sub_agent_id_key" ON "app"."memberships"("id", "main_agent_id", "sub_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_main_agent_id_sub_agent_id_app_user_id_role_key" ON "app"."memberships"("main_agent_id", "sub_agent_id", "app_user_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_one_operator_per_user" ON "app"."memberships"("main_agent_id", "app_user_id") WHERE (role = 'OPERATOR');

-- CreateIndex
CREATE UNIQUE INDEX "platform_grants_app_user_id_role_key" ON "app"."platform_grants"("app_user_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "customers_id_main_agent_id_key" ON "app"."customers"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_main_agent_id_customer_reference_key" ON "app"."customers"("main_agent_id", "customer_reference");

-- CreateIndex
CREATE UNIQUE INDEX "customer_mobile_one_active_contact" ON "app"."customer_mobile_assignments"("customer_id") WHERE (is_active_contact);

-- CreateIndex
CREATE UNIQUE INDEX "customer_mobile_one_current_owner" ON "app"."customer_mobile_assignments"("main_agent_id", "e164") WHERE (ended_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "customer_documents_id_main_agent_id_customer_id_key" ON "app"."customer_documents"("id", "main_agent_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "funding_facilities_main_agent_id_currency_code_key" ON "app"."funding_facilities"("main_agent_id", "currency_code");

-- CreateIndex
CREATE UNIQUE INDEX "sub_agent_limits_sub_agent_id_currency_code_key" ON "app"."sub_agent_limits"("sub_agent_id", "currency_code");

-- CreateIndex
CREATE UNIQUE INDEX "operator_limits_membership_id_currency_code_key" ON "app"."operator_limits"("membership_id", "currency_code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_id_main_agent_id_key" ON "app"."ledger_accounts"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_main_agent_id_currency_code_kind_key" ON "app"."ledger_accounts"("main_agent_id", "currency_code", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_id_main_agent_id_key" ON "app"."journal_entries"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_id_main_agent_id_key" ON "app"."receipts"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_main_agent_id_reference_key" ON "app"."receipts"("main_agent_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "remittances_id_main_agent_id_key" ON "app"."remittances"("id", "main_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "remittances_main_agent_id_transfer_reference_key" ON "app"."remittances"("main_agent_id", "transfer_reference");

-- CreateIndex
CREATE UNIQUE INDEX "remittance_agent_participations_remittance_id_side_key" ON "app"."remittance_agent_participations"("remittance_id", "side");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_requests_main_agent_id_idempotency_key_key" ON "app"."idempotency_requests"("main_agent_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "provider_events_provider_provider_event_id_key" ON "app"."provider_events"("provider", "provider_event_id");

-- AddForeignKey
ALTER TABLE "app"."sub_agents" ADD CONSTRAINT "sub_agents_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."memberships" ADD CONSTRAINT "memberships_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."memberships" ADD CONSTRAINT "memberships_sub_agent_id_main_agent_id_fkey" FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."memberships" ADD CONSTRAINT "memberships_app_user_id_fkey" FOREIGN KEY ("app_user_id") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."platform_grants" ADD CONSTRAINT "platform_grants_app_user_id_fkey" FOREIGN KEY ("app_user_id") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customers" ADD CONSTRAINT "customers_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_mobile_assignments" ADD CONSTRAINT "customer_mobile_assignments_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_mobile_assignments" ADD CONSTRAINT "customer_mobile_assignments_customer_id_main_agent_id_fkey" FOREIGN KEY ("customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_mobile_assignments" ADD CONSTRAINT "customer_mobile_assignments_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_documents" ADD CONSTRAINT "customer_documents_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_documents" ADD CONSTRAINT "customer_documents_customer_id_main_agent_id_fkey" FOREIGN KEY ("customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_documents" ADD CONSTRAINT "customer_documents_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."customer_documents" ADD CONSTRAINT "customer_documents_previous_document_id_main_agent_id_cust_fkey" FOREIGN KEY ("previous_document_id", "main_agent_id", "customer_id") REFERENCES "app"."customer_documents"("id", "main_agent_id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."funding_facilities" ADD CONSTRAINT "funding_facilities_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."funding_facilities" ADD CONSTRAINT "funding_facilities_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."sub_agent_limits" ADD CONSTRAINT "sub_agent_limits_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."sub_agent_limits" ADD CONSTRAINT "sub_agent_limits_sub_agent_id_main_agent_id_fkey" FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."sub_agent_limits" ADD CONSTRAINT "sub_agent_limits_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."operator_limits" ADD CONSTRAINT "operator_limits_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."operator_limits" ADD CONSTRAINT "operator_limits_membership_id_sub_agent_id_main_agent_id_fkey" FOREIGN KEY ("membership_id", "sub_agent_id", "main_agent_id") REFERENCES "app"."memberships"("id", "sub_agent_id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."operator_limits" ADD CONSTRAINT "operator_limits_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."funding_holds" ADD CONSTRAINT "funding_holds_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."funding_holds" ADD CONSTRAINT "funding_holds_remittance_id_main_agent_id_fkey" FOREIGN KEY ("remittance_id", "main_agent_id") REFERENCES "app"."remittances"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."funding_holds" ADD CONSTRAINT "funding_holds_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ledger_accounts" ADD CONSTRAINT "ledger_accounts_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ledger_accounts" ADD CONSTRAINT "ledger_accounts_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_remittance_id_main_agent_id_fkey" FOREIGN KEY ("remittance_id", "main_agent_id") REFERENCES "app"."remittances"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_entries" ADD CONSTRAINT "journal_entries_receipt_id_main_agent_id_fkey" FOREIGN KEY ("receipt_id", "main_agent_id") REFERENCES "app"."receipts"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_lines" ADD CONSTRAINT "journal_lines_journal_entry_id_main_agent_id_fkey" FOREIGN KEY ("journal_entry_id", "main_agent_id") REFERENCES "app"."journal_entries"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_lines" ADD CONSTRAINT "journal_lines_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."journal_lines" ADD CONSTRAINT "journal_lines_ledger_account_id_main_agent_id_fkey" FOREIGN KEY ("ledger_account_id", "main_agent_id") REFERENCES "app"."ledger_accounts"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."receipts" ADD CONSTRAINT "receipts_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."receipts" ADD CONSTRAINT "receipts_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_receipt_id_main_agent_id_fkey" FOREIGN KEY ("receipt_id", "main_agent_id") REFERENCES "app"."receipts"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."receipt_allocations" ADD CONSTRAINT "receipt_allocations_journal_entry_id_main_agent_id_fkey" FOREIGN KEY ("journal_entry_id", "main_agent_id") REFERENCES "app"."journal_entries"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittances" ADD CONSTRAINT "remittances_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittances" ADD CONSTRAINT "remittances_sender_customer_id_main_agent_id_fkey" FOREIGN KEY ("sender_customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittances" ADD CONSTRAINT "remittances_receiver_customer_id_main_agent_id_fkey" FOREIGN KEY ("receiver_customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittances" ADD CONSTRAINT "remittances_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "app"."currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittance_agent_participations" ADD CONSTRAINT "remittance_agent_participations_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittance_agent_participations" ADD CONSTRAINT "remittance_agent_participations_remittance_id_main_agent_i_fkey" FOREIGN KEY ("remittance_id", "main_agent_id") REFERENCES "app"."remittances"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."remittance_agent_participations" ADD CONSTRAINT "remittance_agent_participations_membership_id_sub_agent_id_fkey" FOREIGN KEY ("membership_id", "sub_agent_id", "main_agent_id") REFERENCES "app"."memberships"("id", "sub_agent_id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."idempotency_requests" ADD CONSTRAINT "idempotency_requests_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."outbox_events" ADD CONSTRAINT "outbox_events_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."provider_events" ADD CONSTRAINT "provider_events_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."provider_events" ADD CONSTRAINT "provider_events_remittance_id_main_agent_id_fkey" FOREIGN KEY ("remittance_id", "main_agent_id") REFERENCES "app"."remittances"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_main_agent_id_fkey" FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Checks, the ownership exclusion constraint, triggers, and the runtime role are not
-- represented in schema.prisma. Keep this section if a later migrate diff omits it.

ALTER TABLE "app"."currencies"
  ADD CONSTRAINT "currencies_exponent_nonnegative" CHECK ("minor_unit_exponent" >= 0);

ALTER TABLE "app"."funding_facilities"
  ADD CONSTRAINT "funding_facilities_approved_credit_nonnegative" CHECK ("approved_credit_minor" >= 0);

ALTER TABLE "app"."sub_agent_limits"
  ADD CONSTRAINT "sub_agent_limits_cap_nonnegative" CHECK ("cap_minor" >= 0);

ALTER TABLE "app"."operator_limits"
  ADD CONSTRAINT "operator_limits_cap_nonnegative" CHECK ("cap_minor" >= 0);

ALTER TABLE "app"."funding_holds"
  ADD CONSTRAINT "funding_holds_amount_nonnegative" CHECK ("amount_minor" >= 0);

ALTER TABLE "app"."receipts"
  ADD CONSTRAINT "receipts_amount_nonnegative" CHECK ("amount_minor" >= 0);

ALTER TABLE "app"."receipt_allocations"
  ADD CONSTRAINT "receipt_allocations_amount_nonnegative" CHECK ("amount_minor" >= 0);

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_amounts_nonnegative" CHECK (
    "source_amount_minor" >= 0
    AND "fee_minor" >= 0
    AND "total_debit_minor" >= 0
  );

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_total_debit" CHECK (
    "total_debit_minor" = "source_amount_minor" + "fee_minor"
  );

ALTER TABLE "app"."journal_lines"
  ADD CONSTRAINT "journal_lines_debit_xor_credit" CHECK (
    "debit_minor" >= 0
    AND "credit_minor" >= 0
    AND ("debit_minor" = 0) <> ("credit_minor" = 0)
  );

ALTER TABLE "app"."customer_mobile_assignments"
  ADD CONSTRAINT "customer_mobile_e164" CHECK ("e164" ~ '^\+[1-9][0-9]{1,14}$');

ALTER TABLE "app"."customer_mobile_assignments"
  ADD CONSTRAINT "customer_mobile_ended_after_assigned" CHECK (
    "ended_at" IS NULL OR "ended_at" >= "assigned_at"
  );

ALTER TABLE "app"."customer_mobile_assignments"
  ADD CONSTRAINT "customer_mobile_active_is_current" CHECK (
    NOT "is_active_contact" OR "ended_at" IS NULL
  );

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_object_key_not_url" CHECK ("object_key" !~* '^https?://');

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_byte_size_nonnegative" CHECK ("byte_size" >= 0);

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "app"."customer_mobile_assignments"
  ADD CONSTRAINT "customer_mobile_no_overlapping_owner"
  EXCLUDE USING gist (
    "main_agent_id" WITH =,
    "e164" WITH =,
    tstzrange("assigned_at", COALESCE("ended_at", 'infinity'), '[)') WITH &&
  );

CREATE FUNCTION "app"."reject_backdated_mobile_assignment"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "app"."customer_mobile_assignments" AS existing
    WHERE existing."main_agent_id" = NEW."main_agent_id"
      AND existing."e164" = NEW."e164"
      AND existing."id" <> NEW."id"
      AND existing."assigned_at" > NEW."assigned_at"
  ) THEN
    RAISE EXCEPTION 'backdated mobile reassignment is not allowed'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_mobile_no_backdate"
BEFORE INSERT OR UPDATE OF "assigned_at", "e164", "main_agent_id"
ON "app"."customer_mobile_assignments"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_backdated_mobile_assignment"();

CREATE FUNCTION "app"."journal_entry_must_balance"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  entry_id uuid;
  tenant_id uuid;
  debits bigint;
  credits bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    entry_id := OLD."journal_entry_id";
    tenant_id := OLD."main_agent_id";
  ELSE
    entry_id := NEW."journal_entry_id";
    tenant_id := NEW."main_agent_id";
  END IF;

  SELECT COALESCE(SUM("debit_minor"), 0), COALESCE(SUM("credit_minor"), 0)
    INTO debits, credits
  FROM "app"."journal_lines"
  WHERE "journal_entry_id" = entry_id
    AND "main_agent_id" = tenant_id;

  IF debits <> credits THEN
    RAISE EXCEPTION 'journal entry % does not balance', entry_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "journal_lines_entry_must_balance"
AFTER INSERT OR UPDATE OR DELETE ON "app"."journal_lines"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "app"."journal_entry_must_balance"();

CREATE FUNCTION "app"."receipt_allocations_within_receipt"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_receipt uuid;
  tenant_id uuid;
  allocated bigint;
  receipt_amount bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_receipt := OLD."receipt_id";
    tenant_id := OLD."main_agent_id";
  ELSE
    target_receipt := NEW."receipt_id";
    tenant_id := NEW."main_agent_id";
  END IF;

  SELECT COALESCE(SUM("amount_minor"), 0)
    INTO allocated
  FROM "app"."receipt_allocations"
  WHERE "receipt_id" = target_receipt
    AND "main_agent_id" = tenant_id;

  SELECT "amount_minor"
    INTO receipt_amount
  FROM "app"."receipts"
  WHERE "id" = target_receipt
    AND "main_agent_id" = tenant_id;

  IF receipt_amount IS NULL OR allocated > receipt_amount THEN
    RAISE EXCEPTION 'receipt allocations exceed the receipt'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "receipt_allocations_within_receipt"
AFTER INSERT OR UPDATE OR DELETE ON "app"."receipt_allocations"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "app"."receipt_allocations_within_receipt"();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime NOLOGIN NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA "app" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "app" TO app_runtime;
REVOKE INSERT, UPDATE, DELETE ON "app"."platform_grants" FROM app_runtime;
GRANT SELECT ON "app"."platform_grants" TO app_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA "app" TO app_runtime;

ALTER DEFAULT PRIVILEGES IN SCHEMA "app"
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;

GRANT app_runtime TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
