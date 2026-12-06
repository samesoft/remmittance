-- A payout operator in the transfer's main agent may open that one transfer when
-- its id matches and the receiver's destination city is the operator's branch city.
-- Opening the screen still does not record participation.

CREATE FUNCTION "app"."transfer_payout_membership"(p_actor uuid, p_remit uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  dest_city text;
  dest_country text;
  mem_id uuid;
BEGIN
  SELECT main_agent_id,
         receiver_customer_id,
         nullif(btrim(destination_city), ''),
         nullif(upper(btrim(destination_country)), '')
    INTO main_id, receiver_id, dest_city, dest_country
  FROM app.remittances
  WHERE id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;

  IF dest_city IS NOT NULL AND dest_country IS NOT NULL THEN
    SELECT m.id INTO mem_id
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    JOIN app.main_agents t ON t.id = m.main_agent_id
    JOIN app.sub_agents s ON s.id = m.sub_agent_id AND s.main_agent_id = m.main_agent_id
    WHERE m.app_user_id = p_actor
      AND m.main_agent_id = main_id
      AND m.role = 'OPERATOR'
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
      AND t.deactivated_at IS NULL
      AND s.deactivated_at IS NULL
      AND lower(btrim(s.locality)) = lower(dest_city)
      AND upper(btrim(s.country_code)) = dest_country
    ORDER BY m.id
    LIMIT 1;
    IF mem_id IS NOT NULL THEN
      RETURN mem_id;
    END IF;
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
  RETURN mem_id;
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
  remit_status text;
  response jsonb;
  mem_id uuid;
  outlet_id uuid;
  ready boolean := false;
BEGIN
  SELECT main_agent_id, status::text
    INTO main_id, remit_status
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
  INSERT INTO app.remittance_agent_participations (
    main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
  ) VALUES (
    main_id, p_remit, mem_id, branch_id, 'PAYOUT', clock_timestamp()
  )
  ON CONFLICT (remittance_id, side) DO NOTHING;
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAYOUT_PENDING', 'side', 'PAYOUT');
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."transfer_payout_membership"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."transfer_payout_membership"(uuid, uuid) TO app_runtime;
