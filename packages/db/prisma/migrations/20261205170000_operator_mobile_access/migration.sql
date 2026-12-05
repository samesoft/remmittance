-- Entering a customer's current mobile lets that operator serve them.
-- The row is not a verification. Documents and payout keep the older check.

CREATE TABLE "app"."operator_customer_access" (
    "membership_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "main_agent_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_customer_access_pkey" PRIMARY KEY ("membership_id", "customer_id")
);

ALTER TABLE "app"."operator_customer_access"
  ADD CONSTRAINT "operator_customer_access_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "app"."memberships"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."operator_customer_access"
  ADD CONSTRAINT "operator_customer_access_customer_id_main_agent_id_fkey"
  FOREIGN KEY ("customer_id", "main_agent_id") REFERENCES "app"."customers"("id", "main_agent_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."operator_customer_access_same_tenant"()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.memberships
    WHERE id = NEW.membership_id
      AND main_agent_id = NEW.main_agent_id
  ) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "operator_customer_access_same_tenant"
BEFORE INSERT OR UPDATE ON "app"."operator_customer_access"
FOR EACH ROW
EXECUTE FUNCTION "app"."operator_customer_access_same_tenant"();

GRANT SELECT, INSERT ON "app"."operator_customer_access" TO app_runtime;

REVOKE ALL ON FUNCTION app.operator_customer_access_same_tenant() FROM PUBLIC;

CREATE OR REPLACE FUNCTION "app"."transfer_serving_membership"(p_actor uuid, p_customer uuid)
RETURNS uuid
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
    UNION ALL
    SELECT 1
    FROM app.operator_customer_access a
    WHERE a.membership_id = mem_id
      AND a.main_agent_id = main_id
      AND a.customer_id = p_customer
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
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
  receiver_id uuid;
  remit_status text;
  mem_id uuid;
  branch_id uuid;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = receiver_id
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = receiver_id)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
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
  )
  ON CONFLICT (remittance_id, side) DO NOTHING;
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAYOUT_PENDING', 'side', 'PAYOUT');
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
  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = receiver_id
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = receiver_id)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT sub_agent_id INTO outlet_id FROM app.memberships WHERE id = mem_id;
  ready := EXISTS (
    SELECT 1 FROM app.receipt_issuer_versions
    WHERE outlet_sub_agent_id = outlet_id
      AND receipt_type = 'PAYOUT'
      AND status = 'PUBLISHED'
  );
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'payoutReceiptReady', ready
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;
