-- The paying operator records the receiver's customer document. The sending
-- operator still cannot open that file. Opening the payout screen does not
-- store the document and does not write participation. Recording the payout
-- requires a received document for the receiver.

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
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_payout_membership(p_actor, p_remit);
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
  );
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'payoutReceiptReady', ready,
    'receiverDocumentRecorded', recorded
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid)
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
  SELECT sub_agent_id INTO branch_id FROM app.memberships WHERE id = mem_id;
  IF NOT EXISTS (
    SELECT 1 FROM app.transfer_receipt_issues
    WHERE remittance_id = p_remit AND receipt_type = 'PAYOUT'
  ) THEN
    PERFORM app.receipt_capture(main_id, p_remit, 'PAYOUT', branch_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.customer_documents d
    JOIN app.remittances r ON r.receiver_customer_id = d.customer_id AND r.main_agent_id = d.main_agent_id
    WHERE r.id = p_remit
      AND d.bytes_received
  ) THEN
    RAISE EXCEPTION 'receiver_document_required' USING ERRCODE = '23514';
  END IF;
  INSERT INTO app.remittance_agent_participations (
    main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
  ) VALUES (
    main_id, p_remit, mem_id, branch_id, 'PAYOUT', clock_timestamp()
  )
  ON CONFLICT (remittance_id, side) DO NOTHING;
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAYOUT_PENDING', 'side', 'PAYOUT');
END;
$fn$;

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
  WHERE customer_id = receiver_id AND main_agent_id = main_id
  ORDER BY created_at DESC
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

REVOKE ALL ON FUNCTION "app"."transfer_open_receiver_document"(uuid, uuid, text, text, date, date, text, text, bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."transfer_open_receiver_document"(uuid, uuid, text, text, date, date, text, text, bigint, text, text) TO app_runtime;
