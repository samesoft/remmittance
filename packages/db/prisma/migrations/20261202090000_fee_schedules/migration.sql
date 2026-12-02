-- Versioned fee configuration. No production rate is inserted.

CREATE TABLE "app"."fee_default_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "version_number" INTEGER NOT NULL,
  "rate_numerator" INTEGER NOT NULL,
  "rate_denominator" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fee_default_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fee_default_versions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "fee_default_versions_rate"
    CHECK ("rate_numerator" > 0 AND "rate_denominator" > "rate_numerator"),
  CONSTRAINT "fee_default_versions_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

CREATE UNIQUE INDEX "fee_default_versions_number" ON "app"."fee_default_versions" ("version_number");
CREATE UNIQUE INDEX "fee_default_versions_one_draft" ON "app"."fee_default_versions" ((1)) WHERE "status" = 'DRAFT';

ALTER TABLE "app"."fee_default_versions"
  ADD CONSTRAINT "fee_default_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_default_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."fee_corridor_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "from_country" CHAR(2) NOT NULL,
  "to_country" CHAR(2) NOT NULL,
  "version_number" INTEGER NOT NULL,
  "rate_numerator" INTEGER NOT NULL,
  "rate_denominator" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fee_corridor_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fee_corridor_versions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "fee_corridor_versions_countries"
    CHECK ("from_country" ~ '^[A-Z]{2}$' AND "to_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "fee_corridor_versions_rate"
    CHECK ("rate_numerator" > 0 AND "rate_denominator" > "rate_numerator"),
  CONSTRAINT "fee_corridor_versions_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

CREATE UNIQUE INDEX "fee_corridor_versions_direction_number"
  ON "app"."fee_corridor_versions" ("from_country", "to_country", "version_number");
CREATE UNIQUE INDEX "fee_corridor_versions_one_draft"
  ON "app"."fee_corridor_versions" ("from_country", "to_country") WHERE "status" = 'DRAFT';

ALTER TABLE "app"."fee_corridor_versions"
  ADD CONSTRAINT "fee_corridor_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_corridor_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."fee_promotions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "title" TEXT NOT NULL,
  "rate_numerator" INTEGER NOT NULL,
  "rate_denominator" INTEGER NOT NULL,
  "all_corridors" BOOLEAN NOT NULL,
  "timezone" TEXT NOT NULL,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "status" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fee_promotions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fee_promotions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "fee_promotions_title" CHECK (char_length("title") BETWEEN 1 AND 80),
  CONSTRAINT "fee_promotions_rate"
    CHECK ("rate_numerator" > 0 AND "rate_denominator" > "rate_numerator"),
  CONSTRAINT "fee_promotions_window" CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "fee_promotions_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

ALTER TABLE "app"."fee_promotions"
  ADD CONSTRAINT "fee_promotions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_promotions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."fee_promotion_corridors" (
  "promotion_id" UUID NOT NULL,
  "from_country" CHAR(2) NOT NULL,
  "to_country" CHAR(2) NOT NULL,
  CONSTRAINT "fee_promotion_corridors_pkey" PRIMARY KEY ("promotion_id", "from_country", "to_country"),
  CONSTRAINT "fee_promotion_corridors_countries"
    CHECK ("from_country" ~ '^[A-Z]{2}$' AND "to_country" ~ '^[A-Z]{2}$')
);

ALTER TABLE "app"."fee_promotion_corridors"
  ADD CONSTRAINT "fee_promotion_corridors_promotion_fkey"
    FOREIGN KEY ("promotion_id") REFERENCES "app"."fee_promotions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."fee_agent_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "from_country" CHAR(2) NOT NULL,
  "to_country" CHAR(2) NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "threshold_minor" BIGINT NOT NULL,
  "rate_numerator" INTEGER NOT NULL,
  "rate_denominator" INTEGER NOT NULL,
  "timezone" TEXT NOT NULL,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "allow_delegation" BOOLEAN NOT NULL,
  "status" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fee_agent_grants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fee_agent_grants_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "fee_agent_grants_countries"
    CHECK ("from_country" ~ '^[A-Z]{2}$' AND "to_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "fee_agent_grants_currency" CHECK ("currency_code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "fee_agent_grants_threshold" CHECK ("threshold_minor" >= 0),
  CONSTRAINT "fee_agent_grants_rate"
    CHECK ("rate_numerator" > 0 AND "rate_denominator" > "rate_numerator"),
  CONSTRAINT "fee_agent_grants_window" CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "fee_agent_grants_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

ALTER TABLE "app"."fee_agent_grants"
  ADD CONSTRAINT "fee_agent_grants_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_agent_grants_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "fee_agent_grants_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."fee_schedule_guard"()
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
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "fee_default_versions_guard"
BEFORE UPDATE OR DELETE ON "app"."fee_default_versions"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_schedule_guard"();

CREATE TRIGGER "fee_corridor_versions_guard"
BEFORE UPDATE OR DELETE ON "app"."fee_corridor_versions"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_schedule_guard"();

CREATE TRIGGER "fee_promotions_guard"
BEFORE UPDATE OR DELETE ON "app"."fee_promotions"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_schedule_guard"();

CREATE TRIGGER "fee_agent_grants_guard"
BEFORE UPDATE OR DELETE ON "app"."fee_agent_grants"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_schedule_guard"();

CREATE FUNCTION "app"."fee_promotion_corridor_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO parent_status FROM app.fee_promotions WHERE id = OLD.promotion_id;
  ELSE
    SELECT status INTO parent_status FROM app.fee_promotions WHERE id = NEW.promotion_id;
  END IF;
  IF parent_status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "fee_promotion_corridors_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "app"."fee_promotion_corridors"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_promotion_corridor_guard"();

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."fee_default_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."fee_corridor_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."fee_promotions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."fee_promotion_corridors" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."fee_agent_grants" TO app_runtime;
