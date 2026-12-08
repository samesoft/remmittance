-- A platform administrator can list a customer's document record.
-- The list uses a masked number and does not return the file, object key,
-- file name, hash, or bucket.

CREATE FUNCTION "app"."platform_customer_documents"(p_actor uuid, p_customer uuid)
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
      AND g.role = 'PLATFORM_ADMIN'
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
        'previousDocumentId', previous_document_id,
        'createdAt', created_at
      )
      ORDER BY created_at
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

REVOKE ALL ON FUNCTION app.platform_customer_documents(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_customer_documents(uuid, uuid) TO app_runtime;
