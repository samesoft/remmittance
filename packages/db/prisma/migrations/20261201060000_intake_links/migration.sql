-- Secure intake links. The raw invitation secret is never stored.
-- A preview request does not change these rows.

ALTER TABLE "app"."customer_intake_sessions"
  ADD COLUMN "capture_mode" TEXT NOT NULL DEFAULT 'DEVICE',
  ADD COLUMN "operator_status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  ADD COLUMN "provider_delivery_status" TEXT,
  ADD COLUMN "whatsapp_e164" TEXT,
  ADD COLUMN "whatsapp_consent_at" TIMESTAMPTZ(6),
  ADD COLUMN "remittance_id" UUID;

ALTER TABLE "app"."customer_intake_sessions" DISABLE TRIGGER "customer_intake_sessions_pin";

UPDATE "app"."customer_intake_sessions"
SET "operator_status" = 'SUBMITTED'
WHERE "status" = 'SUBMITTED';

ALTER TABLE "app"."customer_intake_sessions" ENABLE TRIGGER "customer_intake_sessions_pin";

ALTER TABLE "app"."customer_intake_sessions"
  ADD CONSTRAINT "customer_intake_sessions_capture_mode"
    CHECK ("capture_mode" IN ('DEVICE', 'WHATSAPP')),
  ADD CONSTRAINT "customer_intake_sessions_operator_status"
    CHECK ("operator_status" IN ('NOT_SENT', 'SENT', 'IN_PROGRESS', 'SUBMITTED', 'EXPIRED', 'CANCELLED')),
  ADD CONSTRAINT "customer_intake_sessions_delivery_status"
    CHECK ("provider_delivery_status" IS NULL OR "provider_delivery_status" IN ('PENDING', 'SENT', 'FAILED')),
  ADD CONSTRAINT "customer_intake_sessions_whatsapp_e164"
    CHECK ("whatsapp_e164" IS NULL OR "whatsapp_e164" ~ '^\+[1-9][0-9]{1,14}$'),
  ADD CONSTRAINT "customer_intake_sessions_whatsapp_consent"
    CHECK ("capture_mode" <> 'WHATSAPP' OR "whatsapp_consent_at" IS NOT NULL);

ALTER TABLE "app"."customer_intake_sessions"
  ADD CONSTRAINT "customer_intake_sessions_remittance_fkey"
    FOREIGN KEY ("remittance_id", "main_agent_id")
    REFERENCES "app"."remittances" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."customer_intake_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "intake_session_id" UUID NOT NULL,
  "token_sha256" CHAR(64) NOT NULL,
  "status" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "scope" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_intake_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_intake_invitations_status"
    CHECK ("status" IN ('ACTIVE', 'SUPERSEDED', 'REVOKED', 'EXPIRED')),
  CONSTRAINT "customer_intake_invitations_scope_shape"
    CHECK (
      jsonb_exists("scope", 'intakeSessionId')
      AND jsonb_exists("scope", 'mainAgentId')
      AND jsonb_exists("scope", 'membershipId')
      AND jsonb_exists("scope", 'intakeRole')
      AND jsonb_exists("scope", 'formVersionId')
    )
);

CREATE UNIQUE INDEX "customer_intake_invitations_token_sha256_key"
  ON "app"."customer_intake_invitations" ("token_sha256");
CREATE UNIQUE INDEX "intake_one_active_invitation"
  ON "app"."customer_intake_invitations" ("intake_session_id")
  WHERE "status" = 'ACTIVE';

ALTER TABLE "app"."customer_intake_invitations"
  ADD CONSTRAINT "customer_intake_invitations_session_fkey"
    FOREIGN KEY ("intake_session_id")
    REFERENCES "app"."customer_intake_sessions" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."customer_intake_browser_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "intake_session_id" UUID NOT NULL,
  "invitation_id" UUID NOT NULL,
  "token_sha256" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_intake_browser_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_intake_browser_sessions_token_sha256_key"
  ON "app"."customer_intake_browser_sessions" ("token_sha256");

ALTER TABLE "app"."customer_intake_browser_sessions"
  ADD CONSTRAINT "customer_intake_browser_sessions_intake_fkey"
    FOREIGN KEY ("intake_session_id")
    REFERENCES "app"."customer_intake_sessions" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_intake_browser_sessions_invitation_fkey"
    FOREIGN KEY ("invitation_id")
    REFERENCES "app"."customer_intake_invitations" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_intake_invitations" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_intake_browser_sessions" TO app_runtime;
