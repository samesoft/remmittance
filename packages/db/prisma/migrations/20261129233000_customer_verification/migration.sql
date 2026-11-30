-- Verification sessions are not a customer directory and do not grant transfer history.
-- Keep this check if a later migrate diff omits it.

CREATE TYPE "app"."verification_purpose" AS ENUM ('SEND', 'PAYOUT');

CREATE TYPE "app"."verification_status" AS ENUM ('DRAFT', 'APPROVED', 'ABANDONED');

CREATE TABLE "app"."customer_verification_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "main_agent_id" UUID NOT NULL,
    "sub_agent_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "purpose" "app"."verification_purpose" NOT NULL,
    "status" "app"."verification_status" NOT NULL,
    "e164" TEXT NOT NULL,
    "given_name" TEXT NOT NULL,
    "family_name" TEXT NOT NULL,
    "customer_id" UUID,
    "verifier" TEXT,
    "approved_at" TIMESTAMPTZ(6),
    "abandoned_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_verification_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_verification_sessions_membership_id_status_idx"
  ON "app"."customer_verification_sessions"("membership_id", "status");

ALTER TABLE "app"."customer_verification_sessions"
  ADD CONSTRAINT "customer_verification_sessions_main_agent_id_fkey"
  FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."customer_verification_sessions"
  ADD CONSTRAINT "customer_verification_sessions_membership_id_sub_agent_id_fkey"
  FOREIGN KEY ("membership_id", "sub_agent_id", "main_agent_id")
  REFERENCES "app"."memberships"("id", "sub_agent_id", "main_agent_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."customer_verification_sessions"
  ADD CONSTRAINT "customer_verification_sessions_customer_id_main_agent_id_fkey"
  FOREIGN KEY ("customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."customer_verification_sessions"
  ADD CONSTRAINT "customer_verification_e164"
  CHECK ("e164" ~ '^\+[1-9][0-9]{1,14}$');

ALTER TABLE "app"."customer_verification_sessions"
  ADD CONSTRAINT "customer_verification_status_shape"
  CHECK (
    (
      "status" = 'DRAFT'
      AND "customer_id" IS NULL
      AND "verifier" IS NULL
      AND "approved_at" IS NULL
      AND "abandoned_at" IS NULL
    )
    OR (
      "status" = 'ABANDONED'
      AND "customer_id" IS NULL
      AND "verifier" IS NULL
      AND "approved_at" IS NULL
      AND "abandoned_at" IS NOT NULL
    )
    OR (
      "status" = 'APPROVED'
      AND "customer_id" IS NOT NULL
      AND "verifier" = 'FAKE'
      AND "approved_at" IS NOT NULL
      AND "abandoned_at" IS NULL
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_verification_sessions" TO app_runtime;
