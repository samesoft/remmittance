-- Agent setup review and private agent files. Customer document tables and grants stay unchanged.
-- A draft legal name is not the name printed on a receipt. An expired required permit can
-- block a new transfer without rewriting an earlier remittance or the approval record.

ALTER TABLE "app"."organization_registrations"
  ADD COLUMN "lifecycle" TEXT NOT NULL DEFAULT 'RECORDED';

ALTER TABLE "app"."organization_registrations"
  ADD CONSTRAINT "organization_registrations_lifecycle"
    CHECK ("lifecycle" IN ('RECORDED', 'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'CHANGES_REQUESTED'));

ALTER TABLE "app"."agent_requirement_versions"
  ADD COLUMN "expiry_restriction" TEXT NOT NULL DEFAULT 'NONE';

ALTER TABLE "app"."agent_requirement_versions"
  ADD CONSTRAINT "agent_requirement_versions_expiry_restriction"
    CHECK ("expiry_restriction" IN ('NONE', 'BLOCK_NEW_TRANSFERS'));

CREATE TABLE "app"."agent_legal_cases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "sub_agent_id" UUID,
  "status" TEXT NOT NULL DEFAULT 'SETUP_REQUIRED',
  "draft_legal_name" TEXT,
  "draft_trading_name" TEXT,
  "draft_outlet_name" TEXT,
  "draft_legal_relationship" TEXT,
  "draft_email" TEXT,
  "draft_phone" TEXT,
  "draft_address_line1" TEXT,
  "draft_address_line2" TEXT,
  "draft_locality" TEXT,
  "draft_region" TEXT,
  "draft_postal_code" TEXT,
  "draft_country_code" CHAR(2),
  "approved_legal_name" TEXT,
  "approved_trading_name" TEXT,
  "approved_outlet_name" TEXT,
  "approved_legal_relationship" TEXT,
  "approved_email" TEXT,
  "approved_phone" TEXT,
  "approved_address_line1" TEXT,
  "approved_address_line2" TEXT,
  "approved_locality" TEXT,
  "approved_region" TEXT,
  "approved_postal_code" TEXT,
  "approved_country_code" CHAR(2),
  "approved_at" TIMESTAMPTZ(6),
  "submitted_by" UUID,
  "submitted_at" TIMESTAMPTZ(6),
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "review_note" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_legal_cases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_legal_cases_status"
    CHECK ("status" IN ('SETUP_REQUIRED', 'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'CHANGES_REQUESTED')),
  CONSTRAINT "agent_legal_cases_relationship"
    CHECK (
      "draft_legal_relationship" IS NULL
      OR "draft_legal_relationship" IN ('BRANCH_OF_MAIN_AGENT', 'SEPARATELY_REGISTERED_SUB_AGENT')
    ),
  CONSTRAINT "agent_legal_cases_branch_name"
    CHECK (
      "draft_legal_relationship" IS DISTINCT FROM 'BRANCH_OF_MAIN_AGENT'
      OR "draft_legal_name" IS NULL
    ),
  CONSTRAINT "agent_legal_cases_country"
    CHECK ("draft_country_code" IS NULL OR "draft_country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "agent_legal_cases_approved_country"
    CHECK ("approved_country_code" IS NULL OR "approved_country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "agent_legal_cases_reviewer"
    CHECK ("reviewed_by" IS NULL OR "reviewed_by" IS DISTINCT FROM "submitted_by")
);

CREATE UNIQUE INDEX "agent_legal_cases_one_main"
  ON "app"."agent_legal_cases" ("main_agent_id")
  WHERE "sub_agent_id" IS NULL;

CREATE UNIQUE INDEX "agent_legal_cases_one_sub"
  ON "app"."agent_legal_cases" ("sub_agent_id")
  WHERE "sub_agent_id" IS NOT NULL;

ALTER TABLE "app"."agent_legal_cases"
  ADD CONSTRAINT "agent_legal_cases_main_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_legal_cases_sub_agent_fkey"
    FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_legal_cases_submitted_by_fkey"
    FOREIGN KEY ("submitted_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_legal_cases_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."agent_legal_review_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "app_user_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "deactivated_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_legal_review_grants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_legal_review_grants_main_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "agent_legal_review_grants_user_fkey"
    FOREIGN KEY ("app_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "agent_legal_review_grants_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "agent_legal_review_one_active"
  ON "app"."agent_legal_review_grants" ("main_agent_id", "app_user_id")
  WHERE "deactivated_at" IS NULL;

CREATE TABLE "app"."agent_documents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "sub_agent_id" UUID,
  "registration_id" UUID,
  "document_code" TEXT NOT NULL,
  "object_key" TEXT NOT NULL,
  "storage_bucket" TEXT NOT NULL DEFAULT 'quarantine',
  "file_name" TEXT NOT NULL,
  "content_type" TEXT NOT NULL,
  "byte_size" BIGINT NOT NULL,
  "bytes_received" BOOLEAN NOT NULL DEFAULT false,
  "sha256" CHAR(64),
  "scan_status" TEXT NOT NULL DEFAULT 'PENDING',
  "review_status" TEXT NOT NULL DEFAULT 'PENDING',
  "previous_document_id" UUID,
  "actor_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_documents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_documents_code_shape" CHECK ("document_code" ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  CONSTRAINT "agent_documents_object_key_opaque" CHECK ("object_key" ~ '^[a-f0-9]{32}$'),
  CONSTRAINT "agent_documents_storage_bucket" CHECK ("storage_bucket" IN ('quarantine', 'final')),
  CONSTRAINT "agent_documents_final_is_clean"
    CHECK ("storage_bucket" <> 'final' OR "scan_status" = 'CLEAN'),
  CONSTRAINT "agent_documents_clean_was_received"
    CHECK ("scan_status" <> 'CLEAN' OR "bytes_received"),
  CONSTRAINT "agent_documents_byte_size_limit" CHECK ("byte_size" BETWEEN 1 AND 10485760),
  CONSTRAINT "agent_documents_content_type"
    CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
  CONSTRAINT "agent_documents_scan_status" CHECK ("scan_status" IN ('PENDING', 'CLEAN', 'REJECTED')),
  CONSTRAINT "agent_documents_review_status" CHECK ("review_status" IN ('PENDING', 'APPROVED', 'REJECTED')),
  CONSTRAINT "agent_documents_file_name_shape"
    CHECK (char_length("file_name") BETWEEN 1 AND 160 AND "file_name" !~ '[[:cntrl:]]')
);

CREATE UNIQUE INDEX "agent_documents_id_tenant"
  ON "app"."agent_documents" ("id", "main_agent_id");

ALTER TABLE "app"."agent_documents"
  ADD CONSTRAINT "agent_documents_main_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_documents_sub_agent_fkey"
    FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_documents_registration_fkey"
    FOREIGN KEY ("registration_id", "main_agent_id")
    REFERENCES "app"."organization_registrations" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_documents_previous_fkey"
    FOREIGN KEY ("previous_document_id", "main_agent_id")
    REFERENCES "app"."agent_documents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_documents_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."agent_document_upload_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_document_upload_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_document_upload_grants_token_hash_key"
  ON "app"."agent_document_upload_grants" ("token_hash");

ALTER TABLE "app"."agent_document_upload_grants"
  ADD CONSTRAINT "agent_document_upload_grants_document_fkey"
    FOREIGN KEY ("document_id", "main_agent_id")
    REFERENCES "app"."agent_documents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_document_upload_grants_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."agent_document_allow_write"()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('remit.agent_document_write', 'on', true);
END;
$$;

CREATE FUNCTION "app"."reject_uncontrolled_agent_document_write"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user = 'app_runtime'
     AND current_setting('remit.agent_document_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "agent_documents_controlled_write"
BEFORE INSERT OR UPDATE ON "app"."agent_documents"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_uncontrolled_agent_document_write"();

CREATE TRIGGER "agent_document_upload_grants_controlled_write"
BEFORE INSERT OR UPDATE ON "app"."agent_document_upload_grants"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_uncontrolled_agent_document_write"();

CREATE FUNCTION "app"."agent_profile_can_edit"(p_actor uuid, p_main uuid, p_sub uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor AND g.role = 'PLATFORM_ADMIN' AND u.disabled_at IS NULL
  ) OR EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.app_user_id = p_actor
      AND m.main_agent_id = p_main
      AND m.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) OR (
    p_sub IS NOT NULL AND EXISTS (
      SELECT 1
      FROM app.memberships m
      JOIN app.app_users u ON u.id = m.app_user_id
      WHERE m.app_user_id = p_actor
        AND m.main_agent_id = p_main
        AND m.sub_agent_id = p_sub
        AND m.role IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN')
        AND m.deactivated_at IS NULL
        AND u.disabled_at IS NULL
    )
  );
$$;

CREATE FUNCTION "app"."agent_profile_can_review"(p_actor uuid, p_main uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor AND g.role = 'PLATFORM_ADMIN' AND u.disabled_at IS NULL
  ) OR EXISTS (
    SELECT 1
    FROM app.agent_legal_review_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.main_agent_id = p_main
      AND g.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  );
$$;

CREATE FUNCTION "app"."agent_receipt_business_name"(p_main uuid, p_sub uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT COALESCE(
    (
      SELECT NULLIF(btrim(approved_legal_name), '')
      FROM app.agent_legal_cases
      WHERE sub_agent_id = p_sub
        AND approved_legal_relationship = 'SEPARATELY_REGISTERED_SUB_AGENT'
    ),
    (
      SELECT NULLIF(btrim(approved_legal_name), '')
      FROM app.agent_legal_cases
      WHERE main_agent_id = p_main AND sub_agent_id IS NULL
    ),
    (SELECT NULLIF(btrim(legal_name), '') FROM app.main_agents WHERE id = p_main)
  );
$$;

CREATE FUNCTION "app"."agent_document_open_upload"(
  p_actor uuid,
  p_main uuid,
  p_sub uuid,
  p_registration uuid,
  p_code text,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint,
  p_previous uuid,
  p_token_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  object_key text;
  document_id uuid;
BEGIN
  IF NOT app.agent_profile_can_edit(p_actor, p_main, p_sub) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_code !~ '^[A-Z][A-Z0-9_]{1,40}$'
     OR p_content_type NOT IN ('application/pdf', 'image/jpeg', 'image/png')
     OR p_byte_size IS NULL OR p_byte_size < 1 OR p_byte_size > 10485760
     OR p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_sub IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.sub_agents WHERE id = p_sub AND main_agent_id = p_main
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_registration IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.organization_registrations
    WHERE id = p_registration
      AND main_agent_id = p_main
      AND sub_agent_id IS NOT DISTINCT FROM p_sub
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_previous IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.agent_documents
    WHERE id = p_previous
      AND main_agent_id = p_main
      AND sub_agent_id IS NOT DISTINCT FROM p_sub
      AND document_code = p_code
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  object_key := replace(gen_random_uuid()::text, '-', '');
  PERFORM app.agent_document_allow_write();
  INSERT INTO app.agent_documents (
    main_agent_id, sub_agent_id, registration_id, document_code, object_key, storage_bucket,
    file_name, content_type, byte_size, scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    p_main, p_sub, p_registration, p_code, object_key, 'quarantine',
    left(btrim(p_file_name), 160), p_content_type, p_byte_size, 'PENDING', 'PENDING', p_previous, p_actor
  ) RETURNING id INTO document_id;
  INSERT INTO app.agent_document_upload_grants (
    main_agent_id, document_id, actor_user_id, token_hash, expires_at
  ) VALUES (
    p_main, document_id, p_actor, p_token_hash, clock_timestamp() + interval '2 minutes'
  );
  RETURN jsonb_build_object(
    'documentId', document_id,
    'expiresAt', clock_timestamp() + interval '2 minutes'
  );
END;
$fn$;

CREATE FUNCTION "app"."agent_document_store_bytes"(
  p_actor uuid,
  p_token_hash text,
  p_sha text,
  p_size bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  grant_id uuid;
  doc_id uuid;
  declared bigint;
BEGIN
  SELECT g.id, g.document_id INTO grant_id, doc_id
  FROM app.agent_document_upload_grants g
  WHERE btrim(token_hash) = p_token_hash
    AND actor_user_id = p_actor
    AND used_at IS NULL
    AND expires_at > clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT byte_size INTO declared FROM app.agent_documents WHERE id = doc_id FOR UPDATE;
  IF p_size IS DISTINCT FROM declared OR p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.agent_document_allow_write();
  UPDATE app.agent_documents
  SET bytes_received = true, sha256 = p_sha, updated_at = clock_timestamp()
  WHERE id = doc_id;
  UPDATE app.agent_document_upload_grants
  SET used_at = clock_timestamp()
  WHERE id = grant_id;
  RETURN jsonb_build_object('documentId', doc_id);
END;
$fn$;

CREATE FUNCTION "app"."agent_document_apply_scan"(p_document uuid, p_outcome text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  received boolean;
  stored_type text;
BEGIN
  SELECT bytes_received, content_type INTO received, stored_type
  FROM app.agent_documents WHERE id = p_document FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_outcome = 'unavailable' THEN
    RETURN jsonb_build_object('scanStatus', 'PENDING');
  END IF;
  IF NOT received THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  PERFORM app.agent_document_allow_write();
  IF p_outcome = 'rejected' THEN
    UPDATE app.agent_documents
    SET scan_status = 'REJECTED', storage_bucket = 'quarantine', updated_at = clock_timestamp()
    WHERE id = p_document;
    RETURN jsonb_build_object('scanStatus', 'REJECTED');
  END IF;
  IF p_outcome = 'clean' AND stored_type IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    UPDATE app.agent_documents
    SET scan_status = 'CLEAN', storage_bucket = 'final', updated_at = clock_timestamp()
    WHERE id = p_document;
    RETURN jsonb_build_object('scanStatus', 'CLEAN');
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
END;
$fn$;

CREATE FUNCTION "app"."agent_document_read_gate"(p_actor uuid, p_document uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  bucket text;
  scan text;
  review text;
  stored_type text;
  stored_key text;
BEGIN
  SELECT main_agent_id, storage_bucket, scan_status, review_status, content_type, object_key
    INTO main_id, bucket, scan, review, stored_type, stored_key
  FROM app.agent_documents
  WHERE id = p_document;
  IF NOT FOUND OR NOT app.agent_profile_can_review(p_actor, main_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF scan IS DISTINCT FROM 'CLEAN' OR bucket IS DISTINCT FROM 'final' OR review = 'REJECTED' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (main_id, p_actor, 'agent_document.read', 'agent_document', p_document, '{}'::jsonb);
  RETURN jsonb_build_object('contentType', stored_type, 'objectKey', stored_key);
END;
$fn$;

CREATE FUNCTION "app"."agent_legal_block_expired_transfer"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  blocked boolean;
BEGIN
  IF NEW.status::text IS DISTINCT FROM 'PAYOUT_PENDING' OR OLD.status::text = 'PAYOUT_PENDING' THEN
    RETURN NEW;
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM app.organization_registrations r
    JOIN app.agent_legal_cases c
      ON c.main_agent_id = r.main_agent_id
     AND c.sub_agent_id IS NOT DISTINCT FROM r.sub_agent_id
    JOIN app.agent_requirement_versions v
      ON v.status = 'PUBLISHED'
     AND v.expiry_restriction = 'BLOCK_NEW_TRANSFERS'
     AND v.jurisdiction_country = c.approved_country_code
     AND v.jurisdiction_basis = CASE
       WHEN c.approved_legal_relationship = 'BRANCH_OF_MAIN_AGENT' THEN 'OUTLET_OPERATION'
       ELSE 'BUSINESS_REGISTRATION' END
     AND v.entity_type = CASE WHEN r.sub_agent_id IS NULL THEN 'MAIN_AGENT' ELSE 'SUB_AGENT' END
     AND v.legal_relationship IS NOT DISTINCT FROM CASE
       WHEN r.sub_agent_id IS NULL THEN NULL ELSE c.approved_legal_relationship END
     AND (v.jurisdiction_region IS NULL OR v.jurisdiction_region = c.approved_region)
    JOIN app.agent_requirement_items i
      ON i.version_id = v.id
     AND i.item_kind = 'REGISTRATION'
     AND i.item_code = r.registration_type
     AND i.requirement = 'REQUIRED'
    WHERE r.main_agent_id = NEW.main_agent_id
      AND r.lifecycle = 'APPROVED'
      AND r.expires_on IS NOT NULL
      AND r.expires_on < CURRENT_DATE
      AND (
        r.sub_agent_id IS NULL
        OR r.sub_agent_id IN (
          SELECT h.sub_agent_id FROM app.funding_holds h WHERE h.remittance_id = NEW.id
        )
      )
  ) INTO blocked;
  IF blocked THEN
    RAISE EXCEPTION 'agent_permit_expired' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "remittances_agent_permit_expiry"
BEFORE UPDATE OF "status" ON "app"."remittances"
FOR EACH ROW
EXECUTE FUNCTION "app"."agent_legal_block_expired_transfer"();

REVOKE ALL ON FUNCTION "app"."agent_document_allow_write"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_document_allow_write"() TO app_runtime;
REVOKE ALL ON FUNCTION "app"."reject_uncontrolled_agent_document_write"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."agent_profile_can_edit"(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_profile_can_edit"(uuid, uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_profile_can_review"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_profile_can_review"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_receipt_business_name"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_receipt_business_name"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_document_open_upload"(uuid, uuid, uuid, uuid, text, text, text, bigint, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_document_open_upload"(uuid, uuid, uuid, uuid, text, text, text, bigint, uuid, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_document_store_bytes"(uuid, text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_document_store_bytes"(uuid, text, text, bigint) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_document_apply_scan"(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_document_apply_scan"(uuid, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_document_read_gate"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."agent_document_read_gate"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."agent_legal_block_expired_transfer"() FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE ON "app"."agent_legal_cases" TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON "app"."agent_legal_review_grants" TO app_runtime;
GRANT SELECT ON "app"."agent_documents" TO app_runtime;
GRANT SELECT ON "app"."agent_document_upload_grants" TO app_runtime;
