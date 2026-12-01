-- Customer form setup. Published versions stay immutable. Intake pins one version.
-- Demonstration templates are not inserted here; an administrator creates them
-- from the settings screen. These templates are not a statement of law.

CREATE TYPE "app"."intake_role" AS ENUM ('SENDER', 'RECEIVER');
CREATE TYPE "app"."form_version_status" AS ENUM ('DRAFT', 'PUBLISHED');
CREATE TYPE "app"."field_requirement" AS ENUM ('REQUIRED', 'OPTIONAL', 'HIDDEN', 'CONDITIONAL');

ALTER TABLE "app"."customers"
  ADD COLUMN "middle_name" TEXT,
  ADD COLUMN "date_of_birth" DATE,
  ADD COLUMN "residence_country" CHAR(2),
  ADD COLUMN "residence_region" TEXT,
  ADD COLUMN "nationality" CHAR(2),
  ADD COLUMN "address_line1" TEXT,
  ADD COLUMN "address_line2" TEXT,
  ADD COLUMN "locality" TEXT,
  ADD COLUMN "postal_code" TEXT,
  ADD COLUMN "occupation" TEXT,
  ADD COLUMN "employment_status" TEXT,
  ADD COLUMN "employer_name" TEXT;

ALTER TABLE "app"."customers"
  ADD CONSTRAINT "customers_middle_name_shape"
    CHECK ("middle_name" IS NULL OR (char_length("middle_name") BETWEEN 1 AND 80 AND "middle_name" !~ '[[:cntrl:]]')),
  ADD CONSTRAINT "customers_residence_country_shape"
    CHECK ("residence_country" IS NULL OR "residence_country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "customers_nationality_shape"
    CHECK ("nationality" IS NULL OR "nationality" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "customers_residence_region_shape"
    CHECK ("residence_region" IS NULL OR (char_length("residence_region") BETWEEN 1 AND 80 AND "residence_region" !~ '[[:cntrl:]]')),
  ADD CONSTRAINT "customers_address_shape"
    CHECK (
      ("address_line1" IS NULL OR (char_length("address_line1") BETWEEN 1 AND 200 AND "address_line1" !~ '[[:cntrl:]]'))
      AND ("address_line2" IS NULL OR (char_length("address_line2") BETWEEN 1 AND 200 AND "address_line2" !~ '[[:cntrl:]]'))
      AND ("locality" IS NULL OR (char_length("locality") BETWEEN 1 AND 120 AND "locality" !~ '[[:cntrl:]]'))
      AND ("postal_code" IS NULL OR (char_length("postal_code") BETWEEN 1 AND 32 AND "postal_code" !~ '[[:cntrl:]]'))
    ),
  ADD CONSTRAINT "customers_occupation_shape"
    CHECK ("occupation" IS NULL OR (char_length("occupation") BETWEEN 1 AND 80 AND "occupation" !~ '[[:cntrl:]]')),
  ADD CONSTRAINT "customers_employment_status_values"
    CHECK ("employment_status" IS NULL OR "employment_status" IN (
      'employed', 'unemployed', 'self_employed', 'student', 'retired', 'other'
    )),
  ADD CONSTRAINT "customers_employer_name_shape"
    CHECK ("employer_name" IS NULL OR (char_length("employer_name") BETWEEN 1 AND 120 AND "employer_name" !~ '[[:cntrl:]]'));

ALTER TABLE "app"."customer_documents"
  ADD COLUMN "recorded_legal_name" TEXT,
  ADD COLUMN "single_name_review" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_legal_name_shape"
    CHECK ("recorded_legal_name" IS NULL OR (
      char_length("recorded_legal_name") BETWEEN 1 AND 160
      AND "recorded_legal_name" !~ '[[:cntrl:]]'
    ));

CREATE TABLE "app"."customer_form_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "form_key" TEXT NOT NULL,
  "version_number" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "status" "app"."form_version_status" NOT NULL DEFAULT 'DRAFT',
  "scope_country" CHAR(2),
  "scope_region" TEXT,
  "intake_role" "app"."intake_role" NOT NULL,
  "demonstration" BOOLEAN NOT NULL DEFAULT false,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "supersedes_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_form_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_form_versions_version_positive" CHECK ("version_number" >= 1),
  CONSTRAINT "customer_form_versions_title_shape"
    CHECK (char_length("title") BETWEEN 1 AND 120 AND "title" !~ '[[:cntrl:]]'),
  CONSTRAINT "customer_form_versions_country_shape"
    CHECK ("scope_country" IS NULL OR "scope_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "customer_form_versions_region_needs_country"
    CHECK ("scope_region" IS NULL OR "scope_country" IS NOT NULL),
  CONSTRAINT "customer_form_versions_region_shape"
    CHECK ("scope_region" IS NULL OR (char_length("scope_region") BETWEEN 1 AND 80 AND "scope_region" !~ '[[:cntrl:]]')),
  CONSTRAINT "customer_form_versions_published_shape"
    CHECK ("status" <> 'PUBLISHED' OR (
      "published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"
    ))
);

CREATE UNIQUE INDEX "customer_form_versions_key_version"
  ON "app"."customer_form_versions" ("form_key", "version_number");
CREATE UNIQUE INDEX "customer_form_one_draft"
  ON "app"."customer_form_versions" ("form_key")
  WHERE "status" = 'DRAFT';

ALTER TABLE "app"."customer_form_versions"
  ADD CONSTRAINT "customer_form_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_form_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_form_versions_supersedes_fkey"
    FOREIGN KEY ("supersedes_id") REFERENCES "app"."customer_form_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."customer_form_fields" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "form_version_id" UUID NOT NULL,
  "field_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "requirement" "app"."field_requirement" NOT NULL,
  "sort_order" INTEGER NOT NULL,
  "condition_field" TEXT,
  "condition_equals" TEXT,
  CONSTRAINT "customer_form_fields_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_form_fields_key_catalog"
    CHECK ("field_key" IN (
      'first_name', 'middle_name', 'last_name', 'date_of_birth', 'residential_address',
      'nationality', 'occupation', 'employment_status', 'employer_name', 'mobile'
    )),
  CONSTRAINT "customer_form_fields_names_required"
    CHECK ("field_key" NOT IN ('first_name', 'last_name') OR "requirement"::text = 'REQUIRED'),
  CONSTRAINT "customer_form_fields_condition_allowlist"
    CHECK (
      ("requirement"::text = 'CONDITIONAL'
        AND "condition_field" = 'employment_status'
        AND "condition_equals" IN ('employed', 'unemployed', 'self_employed', 'student', 'retired', 'other'))
      OR ("requirement"::text <> 'CONDITIONAL' AND "condition_field" IS NULL AND "condition_equals" IS NULL)
    ),
  CONSTRAINT "customer_form_fields_label_shape"
    CHECK (char_length("label") BETWEEN 1 AND 80 AND "label" !~ '[[:cntrl:]]')
);

CREATE UNIQUE INDEX "customer_form_fields_version_key"
  ON "app"."customer_form_fields" ("form_version_id", "field_key");

ALTER TABLE "app"."customer_form_fields"
  ADD CONSTRAINT "customer_form_fields_version_fkey"
    FOREIGN KEY ("form_version_id") REFERENCES "app"."customer_form_versions" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "app"."customer_form_document_requirements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "form_version_id" UUID NOT NULL,
  "document_type" "app"."document_type" NOT NULL,
  "requirement" "app"."field_requirement" NOT NULL,
  CONSTRAINT "customer_form_document_requirements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_form_documents_requirement"
    CHECK ("requirement"::text IN ('REQUIRED', 'OPTIONAL'))
);

CREATE UNIQUE INDEX "customer_form_documents_version_type"
  ON "app"."customer_form_document_requirements" ("form_version_id", "document_type");

ALTER TABLE "app"."customer_form_document_requirements"
  ADD CONSTRAINT "customer_form_documents_version_fkey"
    FOREIGN KEY ("form_version_id") REFERENCES "app"."customer_form_versions" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "app"."customer_intake_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "sub_agent_id" UUID NOT NULL,
  "membership_id" UUID NOT NULL,
  "intake_role" "app"."intake_role" NOT NULL,
  "residence_country" CHAR(2) NOT NULL,
  "residence_region" TEXT,
  "form_version_id" UUID NOT NULL,
  "status" TEXT NOT NULL,
  "customer_id" UUID,
  "first_name" TEXT,
  "middle_name" TEXT,
  "last_name" TEXT,
  "pending_e164" TEXT,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submitted_at" TIMESTAMPTZ(6),
  CONSTRAINT "customer_intake_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_intake_sessions_status" CHECK ("status" IN ('DRAFT', 'SUBMITTED')),
  CONSTRAINT "customer_intake_sessions_country" CHECK ("residence_country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "customer_intake_sessions_region"
    CHECK ("residence_region" IS NULL OR (char_length("residence_region") BETWEEN 1 AND 80 AND "residence_region" !~ '[[:cntrl:]]')),
  CONSTRAINT "customer_intake_sessions_names"
    CHECK (
      ("first_name" IS NULL OR (char_length("first_name") BETWEEN 1 AND 80 AND "first_name" !~ '[[:cntrl:]]'))
      AND ("middle_name" IS NULL OR (char_length("middle_name") BETWEEN 1 AND 80 AND "middle_name" !~ '[[:cntrl:]]'))
      AND ("last_name" IS NULL OR (char_length("last_name") BETWEEN 1 AND 80 AND "last_name" !~ '[[:cntrl:]]'))
    ),
  CONSTRAINT "customer_intake_sessions_mobile"
    CHECK ("pending_e164" IS NULL OR "pending_e164" ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT "customer_intake_sessions_submitted"
    CHECK ("status" <> 'SUBMITTED' OR (
      "first_name" IS NOT NULL AND "last_name" IS NOT NULL AND "submitted_at" IS NOT NULL AND "customer_id" IS NOT NULL
    ))
);

ALTER TABLE "app"."customer_intake_sessions"
  ADD CONSTRAINT "customer_intake_sessions_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_intake_sessions_membership_fkey"
    FOREIGN KEY ("membership_id", "sub_agent_id", "main_agent_id")
    REFERENCES "app"."memberships" ("id", "sub_agent_id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_intake_sessions_form_fkey"
    FOREIGN KEY ("form_version_id") REFERENCES "app"."customer_form_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_intake_sessions_customer_fkey"
    FOREIGN KEY ("customer_id", "main_agent_id")
    REFERENCES "app"."customers" ("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "customer_intake_sessions_actor_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "customer_intake_sessions_form_idx"
  ON "app"."customer_intake_sessions" ("form_version_id");

CREATE TABLE "app"."customer_intake_answers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "intake_session_id" UUID NOT NULL,
  "field_key" TEXT NOT NULL,
  "value_text" TEXT NOT NULL,
  CONSTRAINT "customer_intake_answers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_intake_answers_key_catalog"
    CHECK ("field_key" IN (
      'date_of_birth', 'residential_address', 'nationality', 'occupation',
      'employment_status', 'employer_name'
    )),
  CONSTRAINT "customer_intake_answers_value_shape"
    CHECK (char_length("value_text") BETWEEN 1 AND 500 AND "value_text" !~ '[[:cntrl:]]')
);

CREATE UNIQUE INDEX "customer_intake_answers_session_key"
  ON "app"."customer_intake_answers" ("intake_session_id", "field_key");

ALTER TABLE "app"."customer_intake_answers"
  ADD CONSTRAINT "customer_intake_answers_session_fkey"
    FOREIGN KEY ("intake_session_id") REFERENCES "app"."customer_intake_sessions" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION "app"."customer_form_version_guard"()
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
  IF NEW.form_key IS DISTINCT FROM OLD.form_key
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.scope_country IS DISTINCT FROM OLD.scope_country
     OR NEW.scope_region IS DISTINCT FROM OLD.scope_region
     OR NEW.intake_role IS DISTINCT FROM OLD.intake_role
     OR NEW.demonstration IS DISTINCT FROM OLD.demonstration
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status = 'DRAFT' AND EXISTS (
    SELECT 1 FROM "app"."customer_form_versions" existing
    WHERE existing.status = 'PUBLISHED'
      AND existing.id <> NEW.id
      AND existing.form_key <> NEW.form_key
      AND existing.intake_role = NEW.intake_role
      AND existing.scope_country IS NOT DISTINCT FROM NEW.scope_country
      AND existing.scope_region IS NOT DISTINCT FROM NEW.scope_region
  ) THEN
    RAISE EXCEPTION 'ambiguous' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_form_versions_guard"
BEFORE UPDATE OR DELETE ON "app"."customer_form_versions"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_form_version_guard"();

CREATE FUNCTION "app"."customer_form_child_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status "app"."form_version_status";
  parent_id uuid := COALESCE(NEW.form_version_id, OLD.form_version_id);
BEGIN
  SELECT status INTO parent_status FROM "app"."customer_form_versions" WHERE id = parent_id;
  IF parent_status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_form_fields_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "app"."customer_form_fields"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_form_child_guard"();

CREATE TRIGGER "customer_form_documents_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "app"."customer_form_document_requirements"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_form_child_guard"();

CREATE FUNCTION "app"."customer_intake_pin"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'SUBMITTED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.form_version_id IS DISTINCT FROM OLD.form_version_id
     OR NEW.residence_country IS DISTINCT FROM OLD.residence_country
     OR NEW.residence_region IS DISTINCT FROM OLD.residence_region
     OR NEW.intake_role IS DISTINCT FROM OLD.intake_role
     OR NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id
     OR NEW.sub_agent_id IS DISTINCT FROM OLD.sub_agent_id
     OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_intake_sessions_pin"
BEFORE UPDATE ON "app"."customer_intake_sessions"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_intake_pin"();

CREATE FUNCTION "app"."customer_intake_answer_open"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status text;
  parent_id uuid := COALESCE(NEW.intake_session_id, OLD.intake_session_id);
BEGIN
  SELECT status INTO parent_status FROM "app"."customer_intake_sessions" WHERE id = parent_id;
  IF parent_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_intake_answers_open"
BEFORE INSERT OR UPDATE OR DELETE ON "app"."customer_intake_answers"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_intake_answer_open"();

CREATE OR REPLACE FUNCTION "app"."document_metadata"(p_actor uuid, p_customer uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  reviewer boolean := false;
BEGIN
  BEGIN
    PERFORM app.document_reviewer_for(p_actor, p_customer);
    reviewer := true;
  EXCEPTION
    WHEN SQLSTATE '02000' THEN
      reviewer := false;
  END;
  IF NOT reviewer THEN
    PERFORM app.document_operator_can_serve(p_actor, p_customer);
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', id,
        'documentType', document_type,
        'issuingCountry', btrim(issuing_country),
        'issueDate', issue_date,
        'expiryDate', expiry_date,
        'maskedNumber', app.mask_document_number(document_number),
        'scanStatus', scan_status,
        'reviewStatus', review_status,
        'singleNameReview', single_name_review,
        'recordedLegalName', recorded_legal_name,
        'previousDocumentId', previous_document_id,
        'createdAt', created_at
      ) || CASE WHEN reviewer THEN jsonb_build_object(
        'byteSize', byte_size,
        'contentType', content_type
      ) ELSE '{}'::jsonb END
      ORDER BY created_at
    )
    FROM app.customer_documents
    WHERE customer_id = p_customer
  ), '[]'::jsonb);
END;
$fn$;

CREATE FUNCTION "app"."document_record_legal_name"(
  p_actor uuid,
  p_customer uuid,
  p_document uuid,
  p_legal_name text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  allowed boolean := false;
  single_name boolean;
  cleaned text := btrim(p_legal_name);
BEGIN
  IF cleaned IS NULL OR char_length(cleaned) < 1 OR char_length(cleaned) > 160 OR cleaned ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT main_agent_id INTO main_id
  FROM app.customer_documents
  WHERE id = p_document AND customer_id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    JOIN app.main_agents t ON t.id = m.main_agent_id
    JOIN app.sub_agents s ON s.id = m.sub_agent_id
    WHERE m.app_user_id = p_actor
      AND m.main_agent_id = main_id
      AND m.role = 'DOCUMENT_REVIEWER'
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
      AND t.deactivated_at IS NULL
      AND s.deactivated_at IS NULL
  ) OR EXISTS (
    SELECT 1
    FROM app.customer_intake_sessions i
    JOIN app.app_users u ON u.id = i.created_by
    WHERE i.customer_id = p_customer
      AND i.created_by = p_actor
      AND i.status = 'SUBMITTED'
      AND u.disabled_at IS NULL
  ) THEN
    allowed := true;
  END IF;
  IF NOT allowed THEN
    BEGIN
      PERFORM app.document_operator_can_serve(p_actor, p_customer);
      allowed := true;
    EXCEPTION
      WHEN SQLSTATE '02000' THEN
        allowed := false;
    END;
  END IF;
  IF NOT allowed THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  single_name := cleaned !~ '[[:space:]]';
  PERFORM app.document_allow_write();
  UPDATE app.customer_documents
  SET recorded_legal_name = cleaned,
      single_name_review = single_name,
      updated_at = clock_timestamp()
  WHERE id = p_document;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'document_legal_name', 'customer_document', p_document,
    jsonb_build_object('singleNameReview', single_name)
  );
  RETURN jsonb_build_object(
    'id', p_document,
    'singleNameReview', single_name,
    'recordedLegalName', cleaned
  );
END;
$fn$;

REVOKE ALL ON FUNCTION app.document_record_legal_name(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.document_record_legal_name(uuid, uuid, uuid, text) TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_form_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_form_fields" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_form_document_requirements" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_intake_sessions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."customer_intake_answers" TO app_runtime;
