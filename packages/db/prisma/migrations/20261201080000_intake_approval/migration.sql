-- Intake approval creates the customer once and can name that customer on the
-- originating draft. Abandoned photos are not kept indefinitely.

ALTER TABLE "app"."customer_intake_sessions"
  DROP CONSTRAINT "customer_intake_sessions_operator_status";

ALTER TABLE "app"."customer_intake_sessions"
  ADD CONSTRAINT "customer_intake_sessions_operator_status"
    CHECK ("operator_status" IN (
      'NOT_SENT', 'SENT', 'IN_PROGRESS', 'SUBMITTED', 'EXPIRED', 'CANCELLED',
      'CORRECTION_REQUESTED', 'APPROVED', 'REJECTED'
    ));

ALTER TABLE "app"."intake_document_captures"
  ADD COLUMN "retain_until" TIMESTAMPTZ(6),
  ADD COLUMN "bytes_deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN "customer_document_id" UUID;

CREATE TABLE "app"."intake_review_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "app_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "intake_review_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "intake_review_grants_tenant_user"
  ON "app"."intake_review_grants" ("main_agent_id", "app_user_id");

ALTER TABLE "app"."intake_review_grants"
  ADD CONSTRAINT "intake_review_grants_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "intake_review_grants_user_fkey"
    FOREIGN KEY ("app_user_id") REFERENCES "app"."app_users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, DELETE ON "app"."intake_review_grants" TO app_runtime;

CREATE FUNCTION "app"."intake_apply_customer_to_draft"(
  p_actor uuid,
  p_remit uuid,
  p_customer uuid,
  p_side text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  given_name text;
  family_name text;
  tenant uuid;
BEGIN
  IF p_side NOT IN ('SENDER', 'RECEIVER') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT c.given_name, c.family_name, c.main_agent_id
    INTO given_name, family_name, tenant
  FROM app.customers c
  WHERE c.id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM set_config('remit.transfer_terms', 'on', true);
  UPDATE app.remittances r
  SET sender_customer_id = CASE WHEN p_side = 'SENDER' THEN p_customer ELSE r.sender_customer_id END,
      sender_given_name = CASE WHEN p_side = 'SENDER' THEN given_name ELSE r.sender_given_name END,
      sender_family_name = CASE WHEN p_side = 'SENDER' THEN family_name ELSE r.sender_family_name END,
      receiver_customer_id = CASE WHEN p_side = 'RECEIVER' THEN p_customer ELSE r.receiver_customer_id END,
      receiver_given_name = CASE WHEN p_side = 'RECEIVER' THEN given_name ELSE r.receiver_given_name END,
      receiver_family_name = CASE WHEN p_side = 'RECEIVER' THEN family_name ELSE r.receiver_family_name END,
      updated_at = clock_timestamp()
  WHERE r.id = p_remit
    AND r.actor_user_id = p_actor
    AND r.main_agent_id = tenant
    AND r.status = 'DRAFT';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."intake_attach_document"(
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
BEGIN
  SELECT main_agent_id INTO tenant FROM app.customers WHERE id = p_customer;
  IF NOT FOUND OR p_object_key !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  PERFORM app.document_allow_write();
  INSERT INTO app.customer_documents (
    main_agent_id, customer_id, document_type, issuing_country, object_key,
    storage_bucket, file_name, content_type, byte_size, bytes_received, sha256,
    scan_status, review_status, actor_user_id
  ) VALUES (
    tenant, p_customer, p_type::app.document_type, upper(p_country), p_object_key,
    'final', 'document', p_content_type, p_byte_size, true, p_sha,
    'CLEAN', 'UNREVIEWED', p_actor
  ) RETURNING id INTO document_id;
  RETURN document_id;
END;
$fn$;

REVOKE ALL ON FUNCTION app.intake_apply_customer_to_draft(uuid, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.intake_attach_document(uuid, uuid, text, text, text, text, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.intake_apply_customer_to_draft(uuid, uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.intake_attach_document(uuid, uuid, text, text, text, text, bigint, text) TO app_runtime;
