-- Regional sending rules and optional customer limits. These are configuration.
-- They do not post money, and they do not replace agent credit or operator caps.
-- The example amounts in tests are fictional.

ALTER TABLE "app"."main_agents"
  ADD COLUMN "sending_currency_code" CHAR(3),
  ADD COLUMN "compliance_timezone" TEXT;

ALTER TABLE "app"."main_agents"
  ADD CONSTRAINT "main_agents_sending_currency_fkey"
    FOREIGN KEY ("sending_currency_code") REFERENCES "app"."currencies" ("code")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "main_agents_compliance_timezone"
    CHECK ("compliance_timezone" IS NULL OR char_length("compliance_timezone") BETWEEN 1 AND 64);

CREATE FUNCTION "app"."tenant_sending_policy_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.sending_currency_code IS NOT NULL
     AND NEW.sending_currency_code IS DISTINCT FROM OLD.sending_currency_code THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.compliance_timezone IS NOT NULL
     AND NEW.compliance_timezone IS DISTINCT FROM OLD.compliance_timezone THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "main_agents_sending_policy_guard"
BEFORE UPDATE ON "app"."main_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."tenant_sending_policy_guard"();

CREATE TABLE "app"."sending_rule_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "scope_country" CHAR(2) NOT NULL,
  "scope_region" TEXT,
  "version_number" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "single_mode" TEXT NOT NULL,
  "single_amount_minor" BIGINT,
  "monthly_mode" TEXT NOT NULL,
  "monthly_amount_minor" BIGINT,
  "currency_code" CHAR(3) NOT NULL,
  "timezone" TEXT NOT NULL,
  "effective_on" DATE NOT NULL,
  "exceeded_outcome" TEXT NOT NULL DEFAULT 'REQUIRE_COMPLIANCE_REVIEW',
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sending_rule_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sending_rule_versions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "sending_rule_versions_country" CHECK ("scope_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "sending_rule_versions_region"
    CHECK ("scope_region" IS NULL OR (char_length("scope_region") BETWEEN 1 AND 80 AND "scope_region" !~ '[[:cntrl:]]')),
  CONSTRAINT "sending_rule_versions_modes"
    CHECK (
      "single_mode" IN ('INHERIT', 'SET_AMOUNT', 'NO_THRESHOLD')
      AND "monthly_mode" IN ('INHERIT', 'SET_AMOUNT', 'NO_THRESHOLD')
    ),
  CONSTRAINT "sending_rule_versions_country_explicit"
    CHECK ("scope_region" IS NOT NULL OR ("single_mode" <> 'INHERIT' AND "monthly_mode" <> 'INHERIT')),
  CONSTRAINT "sending_rule_versions_single_amount"
    CHECK (
      ("single_mode" = 'SET_AMOUNT' AND "single_amount_minor" > 0)
      OR ("single_mode" <> 'SET_AMOUNT' AND "single_amount_minor" IS NULL)
    ),
  CONSTRAINT "sending_rule_versions_monthly_amount"
    CHECK (
      ("monthly_mode" = 'SET_AMOUNT' AND "monthly_amount_minor" > 0)
      OR ("monthly_mode" <> 'SET_AMOUNT' AND "monthly_amount_minor" IS NULL)
    ),
  CONSTRAINT "sending_rule_versions_outcome"
    CHECK ("exceeded_outcome" = 'REQUIRE_COMPLIANCE_REVIEW'),
  CONSTRAINT "sending_rule_versions_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

CREATE UNIQUE INDEX "sending_rule_versions_scope_version"
  ON "app"."sending_rule_versions" ("main_agent_id", "scope_country", "scope_region", "version_number")
  NULLS NOT DISTINCT;

CREATE UNIQUE INDEX "sending_rule_versions_one_draft"
  ON "app"."sending_rule_versions" ("main_agent_id", "scope_country", "scope_region")
  NULLS NOT DISTINCT
  WHERE "status" = 'DRAFT';

CREATE UNIQUE INDEX "sending_rule_versions_one_effective_date"
  ON "app"."sending_rule_versions" ("main_agent_id", "scope_country", "scope_region", "effective_on")
  NULLS NOT DISTINCT
  WHERE "status" = 'PUBLISHED';

ALTER TABLE "app"."sending_rule_versions"
  ADD CONSTRAINT "sending_rule_versions_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sending_rule_versions_currency_fkey"
    FOREIGN KEY ("currency_code") REFERENCES "app"."currencies" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sending_rule_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sending_rule_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."sending_rule_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'PUBLISHED' THEN
      RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id
     OR NEW.scope_country IS DISTINCT FROM OLD.scope_country
     OR NEW.scope_region IS DISTINCT FROM OLD.scope_region
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sending_rule_versions_guard"
BEFORE UPDATE OR DELETE ON "app"."sending_rule_versions"
FOR EACH ROW
EXECUTE FUNCTION "app"."sending_rule_guard"();

CREATE TABLE "app"."customer_sending_limits" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "version_number" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "single_mode" TEXT NOT NULL,
  "single_amount_minor" BIGINT,
  "monthly_mode" TEXT NOT NULL,
  "monthly_amount_minor" BIGINT,
  "reason" TEXT NOT NULL,
  "effective_on" DATE NOT NULL,
  "expires_on" DATE,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_sending_limits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_sending_limits_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "customer_sending_limits_modes"
    CHECK ("single_mode" IN ('NONE', 'SET_AMOUNT') AND "monthly_mode" IN ('NONE', 'SET_AMOUNT')),
  CONSTRAINT "customer_sending_limits_one_amount"
    CHECK ("single_mode" = 'SET_AMOUNT' OR "monthly_mode" = 'SET_AMOUNT'),
  CONSTRAINT "customer_sending_limits_single_amount"
    CHECK (
      ("single_mode" = 'SET_AMOUNT' AND "single_amount_minor" > 0)
      OR ("single_mode" = 'NONE' AND "single_amount_minor" IS NULL)
    ),
  CONSTRAINT "customer_sending_limits_monthly_amount"
    CHECK (
      ("monthly_mode" = 'SET_AMOUNT' AND "monthly_amount_minor" > 0)
      OR ("monthly_mode" = 'NONE' AND "monthly_amount_minor" IS NULL)
    ),
  CONSTRAINT "customer_sending_limits_reason"
    CHECK (char_length("reason") BETWEEN 1 AND 200 AND "reason" !~ '[[:cntrl:]]'),
  CONSTRAINT "customer_sending_limits_expiry"
    CHECK ("expires_on" IS NULL OR "expires_on" > "effective_on"),
  CONSTRAINT "customer_sending_limits_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

CREATE UNIQUE INDEX "customer_sending_limits_version"
  ON "app"."customer_sending_limits" ("customer_id", "version_number");

CREATE UNIQUE INDEX "customer_sending_limits_one_draft"
  ON "app"."customer_sending_limits" ("customer_id")
  WHERE "status" = 'DRAFT';

CREATE UNIQUE INDEX "customer_sending_limits_one_effective_date"
  ON "app"."customer_sending_limits" ("customer_id", "effective_on")
  WHERE "status" = 'PUBLISHED';

ALTER TABLE "app"."customer_sending_limits"
  ADD CONSTRAINT "customer_sending_limits_customer_fkey"
    FOREIGN KEY ("customer_id", "main_agent_id") REFERENCES "app"."customers" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_sending_limits_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_sending_limits_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."customer_sending_limit_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'PUBLISHED' THEN
      RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_sending_limits_guard"
BEFORE UPDATE OR DELETE ON "app"."customer_sending_limits"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_sending_limit_guard"();

CREATE TABLE "app"."transfer_purposes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "explanation_required" BOOLEAN NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort_order" INTEGER NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transfer_purposes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transfer_purposes_code" UNIQUE ("code"),
  CONSTRAINT "transfer_purposes_code_shape" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  CONSTRAINT "transfer_purposes_label"
    CHECK (char_length("label") BETWEEN 1 AND 80 AND "label" !~ '[[:cntrl:]]')
);

INSERT INTO "app"."transfer_purposes" ("code", "label", "explanation_required", "sort_order") VALUES
  ('FAMILY_SUPPORT', 'Family support', false, 1),
  ('EDUCATION', 'Education', false, 2),
  ('MEDICAL', 'Medical', false, 3),
  ('LIVING_EXPENSES', 'Living expenses', false, 4),
  ('BUSINESS_PAYMENT', 'Business payment', false, 5),
  ('OTHER', 'Other', true, 6);

CREATE FUNCTION "app"."transfer_purpose_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.explanation_required IS DISTINCT FROM OLD.explanation_required THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "transfer_purposes_guard"
BEFORE UPDATE OR DELETE ON "app"."transfer_purposes"
FOR EACH ROW
EXECUTE FUNCTION "app"."transfer_purpose_guard"();

ALTER TABLE "app"."remittances"
  ADD COLUMN "purpose_code" TEXT,
  ADD COLUMN "purpose_label" TEXT,
  ADD COLUMN "purpose_explanation" TEXT;

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_purpose_fkey"
    FOREIGN KEY ("purpose_code") REFERENCES "app"."transfer_purposes" ("code")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "remittances_purpose_snapshot"
    CHECK (
      ("purpose_code" IS NULL AND "purpose_label" IS NULL AND "purpose_explanation" IS NULL)
      OR ("purpose_code" IS NOT NULL AND "purpose_label" IS NOT NULL AND char_length("purpose_label") BETWEEN 1 AND 80)
    ),
  ADD CONSTRAINT "remittances_purpose_explanation"
    CHECK ("purpose_code" IS DISTINCT FROM 'OTHER' OR "purpose_explanation" IS NOT NULL);

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."sending_rule_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_sending_limits" TO app_runtime;
GRANT SELECT, UPDATE ON "app"."transfer_purposes" TO app_runtime;
