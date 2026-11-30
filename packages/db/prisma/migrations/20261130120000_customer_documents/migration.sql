-- Private document commands. Object keys are random hex. app_runtime cannot change a
-- document row unless a controlled function opens the write. A later prisma diff must
-- not drop these checks, the trigger, or the functions.

ALTER TABLE "app"."customer_documents"
  ADD COLUMN "document_number" TEXT,
  ADD COLUMN "storage_bucket" TEXT NOT NULL DEFAULT 'quarantine',
  ADD COLUMN "bytes_received" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_storage_bucket"
    CHECK ("storage_bucket" IN ('quarantine', 'final')),
  ADD CONSTRAINT "customer_documents_final_is_clean"
    CHECK ("storage_bucket" <> 'final' OR "scan_status" = 'CLEAN'),
  ADD CONSTRAINT "customer_documents_clean_was_received"
    CHECK ("scan_status" <> 'CLEAN' OR "bytes_received"),
  ADD CONSTRAINT "customer_documents_byte_size_limit"
    CHECK ("byte_size" <= 10485760),
  ADD CONSTRAINT "customer_documents_content_type"
    CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
  ADD CONSTRAINT "customer_documents_object_key_opaque"
    CHECK ("object_key" ~ '^[a-f0-9]{32}$'),
  ADD CONSTRAINT "customer_documents_number_shape"
    CHECK ("document_number" IS NULL OR "document_number" ~ '^[A-Za-z0-9]{4,32}$');

CREATE TABLE "app"."document_upload_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_upload_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "document_upload_grants_token_hash_key"
  ON "app"."document_upload_grants" ("token_hash");

ALTER TABLE "app"."document_upload_grants"
  ADD CONSTRAINT "document_upload_grants_document_fkey"
    FOREIGN KEY ("document_id", "main_agent_id", "customer_id")
    REFERENCES "app"."customer_documents" ("id", "main_agent_id", "customer_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "document_upload_grants_actor_fkey"
    FOREIGN KEY ("actor_user_id")
    REFERENCES "app"."app_users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."reject_uncontrolled_document_write"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user = 'app_runtime'
     AND current_setting('remit.document_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_documents_controlled_write"
BEFORE INSERT OR UPDATE ON "app"."customer_documents"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_uncontrolled_document_write"();

CREATE TRIGGER "document_upload_grants_controlled_write"
BEFORE INSERT OR UPDATE ON "app"."document_upload_grants"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_uncontrolled_document_write"();

CREATE FUNCTION "app"."document_allow_write"()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('remit.document_write', 'on', true);
END;
$$;

CREATE FUNCTION "app"."document_operator_can_serve"(
  p_actor uuid,
  p_customer uuid
) RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  mem_id uuid;
BEGIN
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.id INTO mem_id
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  JOIN app.main_agents t ON t.id = m.main_agent_id
  JOIN app.sub_agents s ON s.id = m.sub_agent_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.role = 'OPERATOR'
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL
    AND t.deactivated_at IS NULL
    AND s.deactivated_at IS NULL
  LIMIT 1;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = p_customer
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = p_customer)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = p_customer)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
END;
$fn$;

CREATE FUNCTION "app"."document_reviewer_for"(
  p_actor uuid,
  p_customer uuid
) RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  mem_id uuid;
BEGIN
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.id INTO mem_id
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
  LIMIT 1;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
END;
$fn$;

CREATE FUNCTION "app"."mask_document_number"(p_number text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT CASE
    WHEN p_number IS NULL THEN NULL
    ELSE '····' || right(p_number, 4)
  END;
$fn$;

CREATE FUNCTION "app"."document_open_upload"(
  p_actor uuid,
  p_customer uuid,
  p_type text,
  p_country text,
  p_issue date,
  p_expiry date,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint,
  p_number text,
  p_previous uuid,
  p_token_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  safe_name text;
  object_key text;
  document_id uuid;
  expires_at timestamptz;
BEGIN
  PERFORM app.document_operator_can_serve(p_actor, p_customer);
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF p_type NOT IN ('PASSPORT', 'NATIONAL_ID', 'RESIDENCE_PERMIT', 'OTHER')
     OR p_content_type NOT IN ('application/pdf', 'image/jpeg', 'image/png')
     OR p_byte_size IS NULL OR p_byte_size <= 0 OR p_byte_size > 10485760
     OR p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_country IS NULL OR p_country !~ '^[A-Za-z]{2}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_number IS NOT NULL AND p_number !~ '^[A-Za-z0-9]{4,32}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  safe_name := regexp_replace(COALESCE(p_file_name, ''), '^.*[/\\]', '');
  IF length(safe_name) < 1 OR length(safe_name) > 200 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_previous IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE id = p_previous AND customer_id = p_customer AND main_agent_id = main_id
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  object_key := replace(gen_random_uuid()::text, '-', '');
  expires_at := clock_timestamp() + interval '2 minutes';
  PERFORM app.document_allow_write();
  INSERT INTO app.customer_documents (
    main_agent_id, customer_id, document_type, issuing_country, issue_date, expiry_date,
    document_number, object_key, storage_bucket, file_name, content_type, byte_size,
    bytes_received, scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    main_id, p_customer, p_type::app.document_type, upper(p_country), p_issue, p_expiry,
    p_number, object_key, 'quarantine', safe_name, p_content_type, p_byte_size,
    false, 'PENDING', 'UNREVIEWED', p_previous, p_actor
  ) RETURNING id INTO document_id;
  INSERT INTO app.document_upload_grants (
    main_agent_id, customer_id, document_id, actor_user_id, token_hash, expires_at
  ) VALUES (
    main_id, p_customer, document_id, p_actor, p_token_hash, expires_at
  );
  RETURN jsonb_build_object(
    'documentId', document_id,
    'objectKey', object_key,
    'expiresAt', to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$fn$;

CREATE FUNCTION "app"."document_store_bytes"(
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
  grant_row app.document_upload_grants%ROWTYPE;
  declared bigint;
  stored_key text;
  stored_type text;
BEGIN
  SELECT * INTO grant_row
  FROM app.document_upload_grants
  WHERE btrim(token_hash) = p_token_hash
  FOR UPDATE;
  IF NOT FOUND
     OR grant_row.actor_user_id <> p_actor
     OR grant_row.used_at IS NOT NULL
     OR grant_row.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT byte_size, object_key, content_type
    INTO declared, stored_key, stored_type
  FROM app.customer_documents
  WHERE id = grant_row.document_id
  FOR UPDATE;
  IF p_size IS DISTINCT FROM declared OR p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.document_allow_write();
  UPDATE app.customer_documents
  SET bytes_received = true, sha256 = p_sha, updated_at = clock_timestamp()
  WHERE id = grant_row.document_id;
  UPDATE app.document_upload_grants
  SET used_at = clock_timestamp()
  WHERE id = grant_row.id;
  RETURN jsonb_build_object(
    'documentId', grant_row.document_id,
    'customerId', grant_row.customer_id,
    'objectKey', stored_key,
    'contentType', stored_type
  );
END;
$fn$;

CREATE FUNCTION "app"."document_apply_scan"(
  p_document uuid,
  p_outcome text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  received boolean;
  stored_type text;
  current_scan text;
BEGIN
  SELECT bytes_received, content_type, scan_status::text
    INTO received, stored_type, current_scan
  FROM app.customer_documents
  WHERE id = p_document
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_outcome = 'unavailable' THEN
    RETURN jsonb_build_object('scanStatus', current_scan);
  END IF;
  IF NOT received THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  PERFORM app.document_allow_write();
  IF p_outcome = 'rejected' THEN
    UPDATE app.customer_documents
    SET scan_status = 'REJECTED', storage_bucket = 'quarantine', updated_at = clock_timestamp()
    WHERE id = p_document;
    RETURN jsonb_build_object('scanStatus', 'REJECTED');
  END IF;
  IF p_outcome = 'clean'
     AND stored_type IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    UPDATE app.customer_documents
    SET scan_status = 'CLEAN', storage_bucket = 'final', updated_at = clock_timestamp()
    WHERE id = p_document;
    RETURN jsonb_build_object('scanStatus', 'CLEAN');
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
END;
$fn$;

CREATE FUNCTION "app"."document_metadata"(p_actor uuid, p_customer uuid)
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

CREATE FUNCTION "app"."document_review"(
  p_actor uuid,
  p_customer uuid,
  p_document uuid,
  p_decision text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  scan_state text;
  bucket text;
BEGIN
  PERFORM app.document_reviewer_for(p_actor, p_customer);
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT main_agent_id, scan_status::text, storage_bucket
    INTO main_id, scan_state, bucket
  FROM app.customer_documents
  WHERE id = p_document AND customer_id = p_customer
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF scan_state <> 'CLEAN' OR bucket <> 'final' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  PERFORM app.document_allow_write();
  UPDATE app.customer_documents
  SET review_status = p_decision::app.review_status, updated_at = clock_timestamp()
  WHERE id = p_document;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'document_review', 'customer_document', p_document,
    jsonb_build_object('decision', p_decision)
  );
  RETURN jsonb_build_object('id', p_document, 'reviewStatus', p_decision);
END;
$fn$;

CREATE FUNCTION "app"."document_authorize_read"(
  p_actor uuid,
  p_customer uuid,
  p_document uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  scan_state text;
  review_state text;
  bucket text;
  stored_key text;
  stored_type text;
BEGIN
  PERFORM app.document_reviewer_for(p_actor, p_customer);
  SELECT main_agent_id, scan_status::text, review_status::text, storage_bucket, object_key, content_type
    INTO main_id, scan_state, review_state, bucket, stored_key, stored_type
  FROM app.customer_documents
  WHERE id = p_document AND customer_id = p_customer;
  IF NOT FOUND OR scan_state <> 'CLEAN' OR bucket <> 'final' OR review_state = 'REJECTED' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN jsonb_build_object(
    'objectKey', stored_key,
    'contentType', stored_type
  );
END;
$fn$;

CREATE FUNCTION "app"."document_record_read"(
  p_actor uuid,
  p_customer uuid,
  p_document uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
BEGIN
  PERFORM app.document_authorize_read(p_actor, p_customer, p_document);
  SELECT main_agent_id INTO main_id
  FROM app.customer_documents
  WHERE id = p_document AND customer_id = p_customer;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'document_read', 'customer_document', p_document, '{}'::jsonb
  );
  RETURN '{}'::jsonb;
END;
$fn$;

CREATE FUNCTION "app"."document_prepare_rescan"(
  p_actor uuid,
  p_customer uuid,
  p_document uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  allowed boolean := false;
  stored_key text;
  stored_type text;
  scan_state text;
  received boolean;
BEGIN
  BEGIN
    PERFORM app.document_operator_can_serve(p_actor, p_customer);
    allowed := true;
  EXCEPTION
    WHEN SQLSTATE '02000' THEN
      allowed := false;
  END;
  IF NOT allowed THEN
    PERFORM app.document_reviewer_for(p_actor, p_customer);
  END IF;
  SELECT d.object_key, d.content_type, d.scan_status::text, d.bytes_received
    INTO stored_key, stored_type, scan_state, received
  FROM app.customer_documents d
  WHERE d.id = p_document AND d.customer_id = p_customer;
  IF NOT FOUND OR NOT received OR scan_state <> 'PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN jsonb_build_object('objectKey', stored_key, 'contentType', stored_type);
END;
$fn$;

REVOKE ALL ON FUNCTION app.document_allow_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_operator_can_serve(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_reviewer_for(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.mask_document_number(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_uncontrolled_document_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_open_upload(uuid, uuid, text, text, date, date, text, text, bigint, text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_store_bytes(uuid, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_apply_scan(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_metadata(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_review(uuid, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_authorize_read(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_record_read(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.document_prepare_rescan(uuid, uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.document_open_upload(uuid, uuid, text, text, date, date, text, text, bigint, text, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_store_bytes(uuid, text, text, bigint) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_apply_scan(uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_metadata(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_review(uuid, uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_authorize_read(uuid, uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_record_read(uuid, uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.document_prepare_rescan(uuid, uuid, uuid) TO app_runtime;

GRANT SELECT ON app.document_upload_grants TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON app.customer_documents TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON app.document_upload_grants TO app_runtime;
