-- Agent legal profiles and country requirements.
-- Existing agents keep their rows. Incomplete profiles are marked Setup required.
-- Registration numbers are not copied from the platform company, and none are invented.

ALTER TABLE "app"."main_agents"
  ADD COLUMN "legal_setup_status" TEXT NOT NULL DEFAULT 'SETUP_REQUIRED';

ALTER TABLE "app"."main_agents"
  ADD CONSTRAINT "main_agents_legal_setup_status_values"
    CHECK ("legal_setup_status" IN ('SETUP_REQUIRED', 'COMPLETE'));

ALTER TABLE "app"."sub_agents"
  ADD COLUMN "legal_relationship" TEXT,
  ADD COLUMN "legal_setup_status" TEXT NOT NULL DEFAULT 'SETUP_REQUIRED';

ALTER TABLE "app"."sub_agents"
  ADD CONSTRAINT "sub_agents_legal_relationship_values"
    CHECK (
      "legal_relationship" IS NULL
      OR "legal_relationship" IN ('BRANCH_OF_MAIN_AGENT', 'SEPARATELY_REGISTERED_SUB_AGENT')
    ),
  ADD CONSTRAINT "sub_agents_legal_setup_status_values"
    CHECK ("legal_setup_status" IN ('SETUP_REQUIRED', 'COMPLETE'));

CREATE FUNCTION "app"."legal_setup_status_apply"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_TABLE_NAME = 'main_agents' THEN
    NEW.legal_setup_status := CASE
      WHEN NULLIF(btrim(NEW.legal_name), '') IS NOT NULL
       AND NULLIF(btrim(NEW.address_line1), '') IS NOT NULL
       AND NULLIF(btrim(NEW.locality), '') IS NOT NULL
       AND NEW.country_code IS NOT NULL
       AND NULLIF(btrim(NEW.email), '') IS NOT NULL
       AND NULLIF(btrim(NEW.phone), '') IS NOT NULL
      THEN 'COMPLETE'
      ELSE 'SETUP_REQUIRED'
    END;
  ELSE
    NEW.legal_setup_status := CASE
      WHEN NEW.legal_relationship IS NULL
        OR NULLIF(btrim(NEW.address_line1), '') IS NULL
        OR NULLIF(btrim(NEW.locality), '') IS NULL
        OR NEW.country_code IS NULL
      THEN 'SETUP_REQUIRED'
      WHEN NEW.legal_relationship = 'SEPARATELY_REGISTERED_SUB_AGENT'
       AND (
         NULLIF(btrim(NEW.legal_name), '') IS NULL
         OR NULLIF(btrim(NEW.email), '') IS NULL
         OR NULLIF(btrim(NEW.phone), '') IS NULL
       )
      THEN 'SETUP_REQUIRED'
      ELSE 'COMPLETE'
    END;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "main_agents_legal_setup"
BEFORE INSERT OR UPDATE OF
  legal_name, address_line1, locality, country_code, email, phone
ON "app"."main_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."legal_setup_status_apply"();

CREATE TRIGGER "sub_agents_legal_setup"
BEFORE INSERT OR UPDATE OF
  legal_relationship, legal_name, address_line1, locality, country_code, email, phone
ON "app"."sub_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."legal_setup_status_apply"();

UPDATE "app"."main_agents"
SET "legal_setup_status" = CASE
  WHEN NULLIF(btrim("legal_name"), '') IS NOT NULL
   AND NULLIF(btrim("address_line1"), '') IS NOT NULL
   AND NULLIF(btrim("locality"), '') IS NOT NULL
   AND "country_code" IS NOT NULL
   AND NULLIF(btrim("email"), '') IS NOT NULL
   AND NULLIF(btrim("phone"), '') IS NOT NULL
  THEN 'COMPLETE'
  ELSE 'SETUP_REQUIRED'
END;

UPDATE "app"."sub_agents"
SET "legal_setup_status" = 'SETUP_REQUIRED';

CREATE OR REPLACE FUNCTION "app"."main_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || 'code'; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || 'name'; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || 'legal_name'; END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := changed || 'trading_name'; END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := changed || 'registration_number'; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || 'email'; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || 'timezone'; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || 'address_line1'; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || 'address_line2'; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || 'locality'; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || 'region'; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || 'postal_code'; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || 'country_code'; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'; END IF;
        IF NEW.platform_company_id IS DISTINCT FROM OLD.platform_company_id THEN changed := changed || 'platform_company_id'; END IF;
        IF NEW.legal_setup_status IS DISTINCT FROM OLD.legal_setup_status THEN changed := changed || 'legal_setup_status'; END IF;
        IF coalesce(array_length(changed, 1), 0) = 0 THEN
            RETURN NEW;
        END IF;
        action := 'main_agent.updated';
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'SUSPENDED' THEN
            action := 'main_agent.suspended';
        ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACTIVE' THEN
            action := 'main_agent.activated';
        END IF;
    ELSE
        action := 'main_agent.created';
    END IF;

    PERFORM app.audit_organization_event(
        NEW.id,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'main_agent',
        NEW.id,
        jsonb_build_object('status', NEW.status, 'changed', to_jsonb(changed))
    );
    RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."sub_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || 'code'; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || 'name'; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || 'legal_name'; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || 'email'; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || 'timezone'; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || 'address_line1'; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || 'address_line2'; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || 'locality'; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || 'region'; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || 'postal_code'; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || 'country_code'; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'; END IF;
        IF NEW.legal_relationship IS DISTINCT FROM OLD.legal_relationship THEN changed := changed || 'legal_relationship'; END IF;
        IF NEW.legal_setup_status IS DISTINCT FROM OLD.legal_setup_status THEN changed := changed || 'legal_setup_status'; END IF;
        IF coalesce(array_length(changed, 1), 0) = 0 THEN
            RETURN NEW;
        END IF;
        action := 'sub_agent.updated';
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'SUSPENDED' THEN
            action := 'sub_agent.suspended';
        ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACTIVE' THEN
            action := 'sub_agent.activated';
        END IF;
    ELSE
        action := 'sub_agent.created';
    END IF;

    PERFORM app.audit_organization_event(
        NEW.main_agent_id,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'sub_agent',
        NEW.id,
        jsonb_build_object('status', NEW.status, 'changed', to_jsonb(changed))
    );
    RETURN NEW;
END;
$fn$;

CREATE TABLE "app"."organization_registrations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "sub_agent_id" UUID,
  "registration_type" TEXT NOT NULL,
  "issuing_authority" TEXT NOT NULL,
  "jurisdiction_country" CHAR(2) NOT NULL,
  "jurisdiction_region" TEXT,
  "identifier" TEXT NOT NULL,
  "issued_on" DATE,
  "expires_on" DATE,
  "verification_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_registrations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_registrations_type_shape"
    CHECK ("registration_type" ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  CONSTRAINT "organization_registrations_authority_shape"
    CHECK (char_length("issuing_authority") BETWEEN 1 AND 160 AND "issuing_authority" !~ '[[:cntrl:]]'),
  CONSTRAINT "organization_registrations_country_shape"
    CHECK ("jurisdiction_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "organization_registrations_region_shape"
    CHECK (
      "jurisdiction_region" IS NULL
      OR (char_length("jurisdiction_region") BETWEEN 1 AND 80 AND "jurisdiction_region" !~ '[[:cntrl:]]')
    ),
  CONSTRAINT "organization_registrations_identifier_shape"
    CHECK (char_length("identifier") BETWEEN 1 AND 80 AND "identifier" !~ '[[:cntrl:]]'),
  CONSTRAINT "organization_registrations_dates"
    CHECK ("issued_on" IS NULL OR "expires_on" IS NULL OR "expires_on" >= "issued_on"),
  CONSTRAINT "organization_registrations_verification"
    CHECK ("verification_status" IN ('UNVERIFIED', 'VERIFIED', 'REJECTED'))
);

CREATE UNIQUE INDEX "organization_registrations_id_tenant"
  ON "app"."organization_registrations" ("id", "main_agent_id");

ALTER TABLE "app"."organization_registrations"
  ADD CONSTRAINT "organization_registrations_main_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "organization_registrations_branch_fkey"
    FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "organization_registrations_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."organization_registration_guard"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  relationship text;
BEGIN
  IF NEW.sub_agent_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "legal_relationship" INTO relationship
  FROM "app"."sub_agents"
  WHERE "id" = NEW.sub_agent_id AND "main_agent_id" = NEW.main_agent_id;
  IF relationship IS NULL THEN
    RAISE EXCEPTION 'legal relationship is not set' USING ERRCODE = '23514';
  END IF;
  IF relationship = 'BRANCH_OF_MAIN_AGENT' AND EXISTS (
    SELECT 1
    FROM "app"."organization_registrations" parent
    WHERE parent.main_agent_id = NEW.main_agent_id
      AND parent.sub_agent_id IS NULL
      AND parent.identifier = NEW.identifier
  ) THEN
    RAISE EXCEPTION 'branch registration duplicates the parent identifier' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "organization_registrations_guard"
BEFORE INSERT OR UPDATE ON "app"."organization_registrations"
FOR EACH ROW
EXECUTE FUNCTION "app"."organization_registration_guard"();

CREATE TABLE "app"."organization_registration_documents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "registration_id" UUID NOT NULL,
  "main_agent_id" UUID NOT NULL,
  "document_code" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_registration_documents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_registration_documents_code_shape"
    CHECK ("document_code" ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  CONSTRAINT "organization_registration_documents_file_shape"
    CHECK (char_length("file_name") BETWEEN 1 AND 160 AND "file_name" !~ '[[:cntrl:]]')
);

ALTER TABLE "app"."organization_registration_documents"
  ADD CONSTRAINT "organization_registration_documents_registration_fkey"
    FOREIGN KEY ("registration_id", "main_agent_id")
    REFERENCES "app"."organization_registrations" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "organization_registration_documents_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."agent_requirement_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "version_number" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "jurisdiction_country" CHAR(2) NOT NULL,
  "jurisdiction_region" TEXT,
  "jurisdiction_basis" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "legal_relationship" TEXT,
  "no_documents_required" BOOLEAN NOT NULL DEFAULT false,
  "demonstration" BOOLEAN NOT NULL DEFAULT false,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_requirement_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_requirement_versions_version_positive" CHECK ("version_number" >= 1),
  CONSTRAINT "agent_requirement_versions_title_shape"
    CHECK (char_length("title") BETWEEN 1 AND 120 AND "title" !~ '[[:cntrl:]]'),
  CONSTRAINT "agent_requirement_versions_country_shape"
    CHECK ("jurisdiction_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "agent_requirement_versions_region_shape"
    CHECK (
      "jurisdiction_region" IS NULL
      OR (char_length("jurisdiction_region") BETWEEN 1 AND 80 AND "jurisdiction_region" !~ '[[:cntrl:]]')
    ),
  CONSTRAINT "agent_requirement_versions_basis"
    CHECK ("jurisdiction_basis" IN ('BUSINESS_REGISTRATION', 'OUTLET_OPERATION')),
  CONSTRAINT "agent_requirement_versions_entity"
    CHECK (
      ("entity_type" = 'MAIN_AGENT' AND "legal_relationship" IS NULL)
      OR (
        "entity_type" = 'SUB_AGENT'
        AND "legal_relationship" IN ('BRANCH_OF_MAIN_AGENT', 'SEPARATELY_REGISTERED_SUB_AGENT')
      )
    ),
  CONSTRAINT "agent_requirement_versions_status"
    CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  CONSTRAINT "agent_requirement_versions_published_shape"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by")
    )
);

CREATE UNIQUE INDEX "agent_requirement_one_draft"
  ON "app"."agent_requirement_versions" (
    "jurisdiction_country",
    COALESCE("jurisdiction_region", ''),
    "jurisdiction_basis",
    "entity_type",
    COALESCE("legal_relationship", '')
  )
  WHERE "status" = 'DRAFT';

CREATE UNIQUE INDEX "agent_requirement_one_published"
  ON "app"."agent_requirement_versions" (
    "jurisdiction_country",
    COALESCE("jurisdiction_region", ''),
    "jurisdiction_basis",
    "entity_type",
    COALESCE("legal_relationship", '')
  )
  WHERE "status" = 'PUBLISHED';

ALTER TABLE "app"."agent_requirement_versions"
  ADD CONSTRAINT "agent_requirement_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_requirement_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."agent_requirement_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "version_id" UUID NOT NULL,
  "item_kind" TEXT NOT NULL,
  "item_code" TEXT NOT NULL,
  "requirement" TEXT NOT NULL,
  CONSTRAINT "agent_requirement_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_requirement_items_kind"
    CHECK ("item_kind" IN ('REGISTRATION', 'DOCUMENT')),
  CONSTRAINT "agent_requirement_items_code_shape"
    CHECK ("item_code" ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  CONSTRAINT "agent_requirement_items_requirement"
    CHECK ("requirement" IN ('REQUIRED', 'OPTIONAL', 'NOT_APPLICABLE'))
);

CREATE UNIQUE INDEX "agent_requirement_items_version_code"
  ON "app"."agent_requirement_items" ("version_id", "item_kind", "item_code");

ALTER TABLE "app"."agent_requirement_items"
  ADD CONSTRAINT "agent_requirement_items_version_fkey"
    FOREIGN KEY ("version_id") REFERENCES "app"."agent_requirement_versions" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

REVOKE ALL ON FUNCTION "app"."legal_setup_status_apply"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."legal_setup_status_apply"() TO app_runtime;
REVOKE ALL ON FUNCTION "app"."organization_registration_guard"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."organization_registration_guard"() TO app_runtime;

GRANT SELECT, INSERT, UPDATE ON "app"."organization_registrations" TO app_runtime;
GRANT SELECT, INSERT ON "app"."organization_registration_documents" TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON "app"."agent_requirement_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."agent_requirement_items" TO app_runtime;
