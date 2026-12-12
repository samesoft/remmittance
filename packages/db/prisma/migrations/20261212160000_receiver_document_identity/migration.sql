-- The name read from the receiver's document becomes the customer record
-- once, when that document is the first one to become active. A later
-- document does not replace the name. A legal name with no space is not
-- copied. The transfer receipt is not rewritten.

ALTER TABLE "app"."customer_documents"
  ADD COLUMN "identity_given_name" TEXT,
  ADD COLUMN "identity_middle_name" TEXT,
  ADD COLUMN "identity_family_name" TEXT;

ALTER TABLE "app"."customer_documents"
  ADD CONSTRAINT "customer_documents_identity_name_shape"
  CHECK (
    (
      "identity_given_name" IS NULL
      AND "identity_middle_name" IS NULL
      AND "identity_family_name" IS NULL
    )
    OR (
      "identity_given_name" IS NOT NULL
      AND "identity_family_name" IS NOT NULL
      AND char_length("identity_given_name") BETWEEN 1 AND 80
      AND char_length("identity_family_name") BETWEEN 1 AND 80
      AND "identity_given_name" !~ '[[:cntrl:]]'
      AND "identity_family_name" !~ '[[:cntrl:]]'
      AND (
        "identity_middle_name" IS NULL
        OR (
          char_length("identity_middle_name") BETWEEN 1 AND 80
          AND "identity_middle_name" !~ '[[:cntrl:]]'
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION "app"."document_make_active"(p_document uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  customer uuid;
  already boolean;
  had_other boolean;
BEGIN
  SELECT customer_id, is_active
    INTO customer, already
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
  SELECT EXISTS (
    SELECT 1
    FROM app.customer_documents
    WHERE customer_id = customer
      AND is_active
      AND id <> p_document
  ) INTO had_other;
  UPDATE app.customer_documents
  SET is_active = false, updated_at = clock_timestamp()
  WHERE customer_id = customer AND id <> p_document AND is_active;
  UPDATE app.customer_documents
  SET is_active = true, updated_at = clock_timestamp()
  WHERE id = p_document AND NOT is_active;
  IF already OR had_other THEN
    RETURN;
  END IF;
  UPDATE app.customers AS person
  SET given_name = document.identity_given_name,
      middle_name = document.identity_middle_name,
      family_name = document.identity_family_name,
      updated_at = clock_timestamp()
  FROM app.customer_documents AS document
  WHERE document.id = p_document
    AND person.id = document.customer_id
    AND document.identity_given_name IS NOT NULL
    AND document.identity_family_name IS NOT NULL
    AND document.single_name_review = false
    AND document.recorded_legal_name IS NOT NULL
    AND position(' ' IN document.recorded_legal_name) > 0
    AND (
      person.given_name IS DISTINCT FROM document.identity_given_name
      OR person.middle_name IS DISTINCT FROM document.identity_middle_name
      OR person.family_name IS DISTINCT FROM document.identity_family_name
    );
  IF NOT FOUND THEN
    RETURN;
  END IF;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  SELECT document.main_agent_id,
         document.actor_user_id,
         'customer_identity_from_document',
         'customer',
         document.customer_id,
         '{}'::jsonb
  FROM app.customer_documents AS document
  WHERE document.id = p_document;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_preview_payout"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  remit_status text;
  response jsonb;
  mem_id uuid;
  outlet_id uuid;
  ready boolean := false;
  recorded boolean := false;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_payout_membership(p_actor, p_remit);
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'PAYOUT'
  ) THEN
    RAISE EXCEPTION 'payout_already_recorded' USING ERRCODE = '23514';
  END IF;
  IF remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT sub_agent_id INTO outlet_id FROM app.memberships WHERE id = mem_id;
  ready := outlet_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id IS NULL
        AND receipt_type = 'PAYOUT'
        AND status = 'PUBLISHED'
    )
    OR EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id = outlet_id
        AND receipt_type = 'PAYOUT'
        AND status = 'PUBLISHED'
    )
  );
  recorded := EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE customer_id = receiver_id
      AND main_agent_id = main_id
      AND bytes_received
      AND scan_status <> 'REJECTED'
      AND review_status <> 'REJECTED'
  );
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'payoutReceiptReady', ready,
    'receiverDocumentRecorded', recorded,
    'payoutOtpRequired', app.payout_otp_required()
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid, p_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  remit_status text;
  mem_id uuid;
  branch_id uuid;
  challenge_id uuid;
  challenge_hash text;
  challenge_attempts integer;
  challenge_expires timestamptz;
BEGIN
  SELECT main_agent_id, status::text
    INTO main_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_payout_membership(p_actor, p_remit);
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'PAYOUT'
  ) THEN
    RAISE EXCEPTION 'payout_already_recorded' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.customer_documents d
    JOIN app.remittances r
      ON r.receiver_customer_id = d.customer_id
     AND r.main_agent_id = d.main_agent_id
    WHERE r.id = p_remit
      AND d.bytes_received
      AND d.scan_status <> 'REJECTED'
      AND d.review_status <> 'REJECTED'
  ) THEN
    RAISE EXCEPTION 'receiver_document_required' USING ERRCODE = '23514';
  END IF;
  IF app.payout_otp_required() THEN
    SELECT id, code_hash, attempts, expires_at
      INTO challenge_id, challenge_hash, challenge_attempts, challenge_expires
    FROM app.payout_otp_challenges
    WHERE remittance_id = p_remit AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    IF challenge_id IS NULL OR challenge_expires <= clock_timestamp() OR challenge_attempts >= 5 THEN
      UPDATE app.payout_otp_challenges
      SET consumed_at = clock_timestamp()
      WHERE id = challenge_id AND consumed_at IS NULL;
      RAISE EXCEPTION 'payout_otp_required' USING ERRCODE = '23514';
    END IF;
    IF p_hash IS NULL OR p_hash IS DISTINCT FROM challenge_hash THEN
      UPDATE app.payout_otp_challenges
      SET attempts = attempts + 1,
          consumed_at = CASE WHEN attempts + 1 >= 5 THEN clock_timestamp() ELSE NULL END
      WHERE id = challenge_id;
      RAISE EXCEPTION 'payout_otp_invalid' USING ERRCODE = '23514';
    END IF;
    UPDATE app.payout_otp_challenges
    SET consumed_at = clock_timestamp()
    WHERE id = challenge_id AND consumed_at IS NULL;
  END IF;
  SELECT sub_agent_id INTO branch_id FROM app.memberships WHERE id = mem_id;
  IF NOT EXISTS (
    SELECT 1 FROM app.transfer_receipt_issues
    WHERE remittance_id = p_remit AND receipt_type = 'PAYOUT'
  ) THEN
    PERFORM app.receipt_capture(main_id, p_remit, 'PAYOUT', branch_id);
  END IF;
  INSERT INTO app.remittance_agent_participations (
    main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
  ) VALUES (
    main_id, p_remit, mem_id, branch_id, 'PAYOUT', clock_timestamp()
  );
  PERFORM app.transfer_confirm_payout(p_remit);
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAID', 'side', 'PAYOUT');
END;
$fn$;

DROP FUNCTION "app"."transfer_open_receiver_document"(uuid, uuid, text, text, date, date, text, text, bigint, text, text);

CREATE FUNCTION "app"."transfer_open_receiver_document"(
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
  p_token_hash text,
  p_given text,
  p_middle text,
  p_family text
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
  given_name text := btrim(p_given);
  middle_name text := NULLIF(btrim(COALESCE(p_middle, '')), '');
  family_name text := btrim(p_family);
  legal_name text;
  single_name boolean;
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
  IF EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE customer_id = receiver_id
      AND main_agent_id = main_id
      AND bytes_received
      AND scan_status <> 'REJECTED'
      AND review_status <> 'REJECTED'
  ) THEN
    RAISE EXCEPTION 'receiver_document_on_file' USING ERRCODE = '23514';
  END IF;
  legal_name := given_name
    || CASE WHEN middle_name IS NULL THEN '' ELSE ' ' || middle_name END
    || ' ' || family_name;
  single_name := legal_name !~ '[[:space:]]';
  IF p_type NOT IN ('PASSPORT', 'NATIONAL_ID', 'RESIDENCE_PERMIT', 'OTHER')
     OR p_content_type NOT IN ('application/pdf', 'image/jpeg', 'image/png')
     OR p_byte_size IS NULL OR p_byte_size <= 0 OR p_byte_size > 10485760
     OR p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_country IS NULL OR p_country !~ '^[A-Za-z]{2}$'
     OR given_name IS NULL OR char_length(given_name) < 1 OR char_length(given_name) > 80 OR given_name ~ '[[:cntrl:]]'
     OR family_name IS NULL OR char_length(family_name) < 1 OR char_length(family_name) > 80 OR family_name ~ '[[:cntrl:]]'
     OR (middle_name IS NOT NULL AND (char_length(middle_name) > 80 OR middle_name ~ '[[:cntrl:]]'))
     OR char_length(legal_name) > 160
     OR single_name THEN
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
    document_number, recorded_legal_name, single_name_review,
    identity_given_name, identity_middle_name, identity_family_name,
    object_key, storage_bucket, file_name, content_type, byte_size,
    bytes_received, scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    main_id, receiver_id, p_type::app.document_type, upper(p_country), p_issue, p_expiry,
    p_number, legal_name, false,
    given_name, middle_name, family_name,
    object_key, 'quarantine', safe_name, p_content_type, p_byte_size,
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

REVOKE ALL ON FUNCTION "app"."transfer_open_receiver_document"(uuid, uuid, text, text, date, date, text, text, bigint, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."transfer_open_receiver_document"(uuid, uuid, text, text, date, date, text, text, bigint, text, text, text, text, text) TO app_runtime;
