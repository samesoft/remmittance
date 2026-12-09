-- A scanned intake stores the expiry and document number that were read,
-- when those values are present. A passport still requires an expiry date.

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
  recorded_expiry date;
  recorded_number text;
BEGIN
  SELECT main_agent_id INTO tenant FROM app.customers WHERE id = p_customer;
  IF NOT FOUND OR p_object_key !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO previous_id
  FROM app.customer_documents
  WHERE customer_id = p_customer AND main_agent_id = tenant AND is_active
  LIMIT 1;
  SELECT
    CASE
      WHEN expiry.confirmed_value ~ '^\d{4}-\d{2}-\d{2}$' THEN expiry.confirmed_value::date
      WHEN expiry.confidence = 'high' AND expiry.suggested_value ~ '^\d{4}-\d{2}-\d{2}$' THEN expiry.suggested_value::date
      ELSE NULL
    END,
    CASE
      WHEN num.confirmed_value ~ '^[A-Za-z0-9]{4,32}$' THEN num.confirmed_value
      WHEN num.confidence = 'high' AND num.suggested_value ~ '^[A-Za-z0-9]{4,32}$' THEN num.suggested_value
      ELSE NULL
    END
  INTO recorded_expiry, recorded_number
  FROM app.intake_document_captures capture
  LEFT JOIN app.intake_extraction_fields expiry
    ON expiry.intake_session_id = capture.intake_session_id AND expiry.field_key = 'expiry'
  LEFT JOIN app.intake_extraction_fields num
    ON num.intake_session_id = capture.intake_session_id AND num.field_key = 'document_number'
  WHERE capture.object_key = p_object_key
  LIMIT 1;
  PERFORM app.document_allow_write();
  INSERT INTO app.customer_documents (
    main_agent_id, customer_id, document_type, issuing_country, expiry_date, document_number, object_key,
    storage_bucket, file_name, content_type, byte_size, bytes_received, sha256,
    scan_status, review_status, previous_document_id, actor_user_id
  ) VALUES (
    tenant, p_customer, p_type::app.document_type, upper(p_country), recorded_expiry, recorded_number, p_object_key,
    'final', 'document', p_content_type, p_byte_size, true, p_sha,
    'CLEAN', 'UNREVIEWED', previous_id, p_actor
  ) RETURNING id INTO document_id;
  PERFORM app.document_make_active(document_id);
  RETURN document_id;
END;
$fn$;
