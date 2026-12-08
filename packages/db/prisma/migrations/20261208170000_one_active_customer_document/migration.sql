-- A customer has one active document. A replacement is a new row.
-- The earlier row stays. The new row becomes active only after a clean scan
-- in the final bucket. Platform compliance can list the masked record and
-- open a replacement. The list still does not return the file.

ALTER TABLE "app"."customer_documents"
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_active_is_clean"
  CHECK (
    NOT "is_active"
    OR (
      "bytes_received"
      AND "scan_status" = 'CLEAN'
      AND "storage_bucket" = 'final'
      AND "review_status" <> 'REJECTED'
    )
  );

WITH chosen AS (
  SELECT DISTINCT ON (customer_id) id
  FROM app.customer_documents
  WHERE bytes_received
    AND scan_status = 'CLEAN'
    AND storage_bucket = 'final'
    AND review_status <> 'REJECTED'
  ORDER BY customer_id, created_at DESC, id DESC
)
UPDATE app.customer_documents AS document
SET is_active = true
FROM chosen
WHERE document.id = chosen.id;

CREATE UNIQUE INDEX "customer_documents_one_active"
  ON "app"."customer_documents" ("customer_id")
  WHERE "is_active";

CREATE FUNCTION "app"."document_make_active"(p_document uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  customer uuid;
BEGIN
  SELECT customer_id INTO customer
  FROM app.customer_documents
  WHERE id = p_document
    AND bytes_received
    AND scan_status = 'CLEAN'
    AND storage_bucket = 'final'
    AND review_status <> 'REJECTED'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM app.document_allow_write();
  PERFORM 1 FROM app.customer_documents WHERE customer_id = customer FOR UPDATE;
  UPDATE app.customer_documents
  SET is_active = false, updated_at = clock_timestamp()
  WHERE customer_id = customer AND id <> p_document AND is_active;
  UPDATE app.customer_documents
  SET is_active = true, updated_at = clock_timestamp()
  WHERE id = p_document AND NOT is_active;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."document_apply_scan"(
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
    PERFORM app.document_make_active(p_document);
    RETURN jsonb_build_object('scanStatus', 'CLEAN');
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."document_review"(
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
  fallback uuid;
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
  SET review_status = p_decision::app.review_status,
      is_active = CASE WHEN p_decision = 'REJECTED' THEN false ELSE is_active END,
      updated_at = clock_timestamp()
  WHERE id = p_document;
  IF p_decision = 'REJECTED' THEN
    SELECT id INTO fallback
    FROM app.customer_documents
    WHERE customer_id = p_customer
      AND id <> p_document
      AND bytes_received
      AND scan_status = 'CLEAN'
      AND storage_bucket = 'final'
      AND review_status <> 'REJECTED'
    ORDER BY created_at DESC, id DESC
    LIMIT 1;
    IF fallback IS NOT NULL THEN
      PERFORM app.document_make_active(fallback);
    END IF;
  END IF;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'document_review', 'customer_document', p_document,
    jsonb_build_object('decision', p_decision)
  );
  RETURN jsonb_build_object('id', p_document, 'reviewStatus', p_decision);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."document_open_upload"(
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
  previous_id uuid;
  compliance boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_COMPLIANCE'
      AND u.disabled_at IS NULL
  ) INTO compliance;
  IF NOT compliance THEN
    PERFORM app.document_operator_can_serve(p_actor, p_customer);
  END IF;
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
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
  previous_id := p_previous;
  IF previous_id IS NULL THEN
    SELECT id INTO previous_id
    FROM app.customer_documents
    WHERE customer_id = p_customer AND main_agent_id = main_id AND is_active
    LIMIT 1;
  ELSIF NOT EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE id = previous_id AND customer_id = p_customer AND main_agent_id = main_id
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  ELSIF EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE customer_id = p_customer AND main_agent_id = main_id AND is_active AND id <> previous_id
  ) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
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
    false, 'PENDING', 'UNREVIEWED', previous_id, p_actor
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

CREATE OR REPLACE FUNCTION "app"."intake_attach_document"(
  p_actor uuid,
  p_customer uuid,
  p_type text,
  p_country text,
  p_object_key text,
  p_content_type text,
  p_byte_size bigint,
  p_sha text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
  document_id uuid;
  previous_id uuid;
BEGIN
  SELECT main_agent_id INTO tenant FROM app.customers WHERE id = p_customer;
  IF NOT FOUND OR p_object_key !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO previous_id
  FROM app.customer_documents
  WHERE customer_id = p_customer AND main_agent_id = tenant AND is_active
  LIMIT 1;
  PERFORM app.document_allow_write();
  INSERT INTO app.customer_documents (
    main_agent_id, customer_id, document_type, issuing_country, object_key,
    storage_bucket, file_name, content_type, byte_size, bytes_received, sha256,
    scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    tenant, p_customer, p_type::app.document_type, upper(p_country), p_object_key,
    'final', 'document', p_content_type, p_byte_size, true, p_sha,
    'CLEAN', 'UNREVIEWED', previous_id, p_actor
  ) RETURNING id INTO document_id;
  PERFORM app.document_make_active(document_id);
  RETURN document_id;
END;
$fn$;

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
        'isActive', is_active,
        'previousDocumentId', previous_document_id,
        'createdAt', created_at
      ) || CASE WHEN reviewer THEN jsonb_build_object(
        'byteSize', byte_size,
        'contentType', content_type
      ) ELSE '{}'::jsonb END
      ORDER BY is_active DESC, created_at DESC
    )
    FROM app.customer_documents
    WHERE customer_id = p_customer
  ), '[]'::jsonb);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."platform_customer_documents"(p_actor uuid, p_customer uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  docs jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role IN ('PLATFORM_ADMIN', 'PLATFORM_COMPLIANCE')
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  docs := COALESCE((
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
        'recordedLegalName', recorded_legal_name,
        'singleNameReview', single_name_review,
        'isActive', is_active,
        'previousDocumentId', previous_document_id,
        'createdAt', created_at
      )
      ORDER BY is_active DESC, created_at DESC
    )
    FROM app.customer_documents
    WHERE customer_id = p_customer
  ), '[]'::jsonb);
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'platform_customer_documents_listed', 'customer', p_customer, '{}'::jsonb
  );
  RETURN docs;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_open_receiver_document"(
  p_actor uuid,
  p_remit uuid,
  p_type text,
  p_country text,
  p_issue date,
  p_expiry date,
  p_file_name text,
  p_content_type text,
  p_byte_size bigint,
  p_number text,
  p_token_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  remit_status text;
  safe_name text;
  object_key text;
  document_id uuid;
  previous_id uuid;
  expires_at timestamptz;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' OR receiver_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM app.transfer_payout_membership(p_actor, p_remit);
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
  SELECT id INTO previous_id
  FROM app.customer_documents
  WHERE customer_id = receiver_id AND main_agent_id = main_id AND is_active
  LIMIT 1;
  object_key := replace(gen_random_uuid()::text, '-', '');
  expires_at := clock_timestamp() + interval '2 minutes';
  PERFORM app.document_allow_write();
  INSERT INTO app.customer_documents (
    main_agent_id, customer_id, document_type, issuing_country, issue_date, expiry_date,
    document_number, object_key, storage_bucket, file_name, content_type, byte_size,
    bytes_received, scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    main_id, receiver_id, p_type::app.document_type, upper(p_country), p_issue, p_expiry,
    p_number, object_key, 'quarantine', safe_name, p_content_type, p_byte_size,
    false, 'PENDING', 'UNREVIEWED', previous_id, p_actor
  ) RETURNING id INTO document_id;
  INSERT INTO app.document_upload_grants (
    main_agent_id, customer_id, document_id, actor_user_id, token_hash, expires_at
  ) VALUES (
    main_id, receiver_id, document_id, p_actor, p_token_hash, expires_at
  );
  RETURN jsonb_build_object(
    'documentId', document_id,
    'expiresAt', to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$fn$;

REVOKE ALL ON FUNCTION app.document_make_active(uuid) FROM PUBLIC;
