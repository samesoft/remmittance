CREATE TABLE "app"."customer_form_countries" (
  "form_version_id" UUID NOT NULL,
  "country_code" CHAR(2) NOT NULL,
  CONSTRAINT "customer_form_countries_pkey" PRIMARY KEY ("form_version_id", "country_code"),
  CONSTRAINT "customer_form_countries_code_shape" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "customer_form_countries_form_fkey"
    FOREIGN KEY ("form_version_id") REFERENCES "app"."customer_form_versions" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "customer_form_countries_country"
  ON "app"."customer_form_countries" ("country_code");

INSERT INTO "app"."customer_form_countries" ("form_version_id", "country_code")
SELECT "id", "scope_country"
FROM "app"."customer_form_versions"
WHERE "scope_country" IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_form_countries" TO app_runtime;

CREATE OR REPLACE FUNCTION "app"."customer_form_child_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "app"."customer_form_version_guard"()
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
  IF NEW.form_key IS DISTINCT FROM OLD.form_key
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.scope_country IS DISTINCT FROM OLD.scope_country
     OR NEW.scope_region IS DISTINCT FROM OLD.scope_region
     OR NEW.intake_role IS DISTINCT FROM OLD.intake_role
     OR NEW.demonstration IS DISTINCT FROM OLD.demonstration
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'PUBLISHED' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.published_by IS DISTINCT FROM OLD.published_by
       OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
      RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status = 'DRAFT' AND NEW.scope_country IS NOT NULL AND EXISTS (
    SELECT 1 FROM "app"."customer_form_versions" existing
    WHERE existing.status = 'PUBLISHED'
      AND existing.id <> NEW.id
      AND existing.form_key <> NEW.form_key
      AND existing.intake_role = NEW.intake_role
      AND existing.scope_country IS NOT NULL
      AND existing.scope_country IS NOT DISTINCT FROM NEW.scope_country
      AND existing.scope_region IS NOT DISTINCT FROM NEW.scope_region
  ) THEN
    RAISE EXCEPTION 'ambiguous' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
