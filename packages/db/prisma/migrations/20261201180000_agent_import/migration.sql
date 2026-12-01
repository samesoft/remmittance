-- Excel import batches for main agents and sub-agents.
-- The uploaded workbook and the row-error report are temporary.
-- Both are removed when retain_until passes. That retention period is 7 days.
-- Audit metadata records the actor, the batch, the workspace, and the count of
-- created records. It does not store registration numbers or spreadsheet rows.

CREATE TABLE "app"."agent_import_batches" (
  "id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "main_agent_id" UUID,
  "actor_user_id" UUID NOT NULL,
  "destination_name" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "upload_sha256" TEXT NOT NULL,
  "upload_bytes" BYTEA,
  "ready_count" INTEGER NOT NULL,
  "warning_count" INTEGER NOT NULL,
  "blocked_count" INTEGER NOT NULL,
  "skipped_count" INTEGER NOT NULL,
  "result" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "committed_at" TIMESTAMPTZ(6),
  "retain_until" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "agent_import_batches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_import_batches_kind" CHECK ("kind" IN ('main-agent', 'sub-agent')),
  CONSTRAINT "agent_import_batches_status" CHECK ("status" IN ('VALIDATED', 'COMMITTED')),
  CONSTRAINT "agent_import_batches_destination" CHECK (
    ("kind" = 'main-agent' AND "main_agent_id" IS NULL)
    OR ("kind" = 'sub-agent' AND "main_agent_id" IS NOT NULL)
  ),
  CONSTRAINT "agent_import_batches_counts" CHECK (
    "ready_count" >= 0 AND "warning_count" >= 0 AND "blocked_count" >= 0 AND "skipped_count" >= 0
  )
);

CREATE INDEX "agent_import_batches_retain_until" ON "app"."agent_import_batches" ("retain_until");

ALTER TABLE "app"."agent_import_batches"
  ADD CONSTRAINT "agent_import_batches_main_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_import_batches_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."agent_import_rows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "batch_id" UUID NOT NULL,
  "excel_row" INTEGER NOT NULL,
  "sheet" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "business_name" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "issues" JSONB NOT NULL,
  "payload" JSONB,
  "created_agent_id" UUID,
  CONSTRAINT "agent_import_rows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_import_rows_sheet" CHECK ("sheet" IN ('Agents', 'Registrations')),
  CONSTRAINT "agent_import_rows_status" CHECK ("status" IN ('ready', 'warning', 'blocked', 'skipped', 'imported'))
);

CREATE INDEX "agent_import_rows_batch" ON "app"."agent_import_rows" ("batch_id", "excel_row");

ALTER TABLE "app"."agent_import_rows"
  ADD CONSTRAINT "agent_import_rows_batch_fkey"
    FOREIGN KEY ("batch_id") REFERENCES "app"."agent_import_batches" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."agent_import_batches" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."agent_import_rows" TO app_runtime;
