-- Recording a payout no longer waits on a received receiver document.
-- The paying operator can still store that file. The sending operator
-- still cannot open it. Opening the payout screen still does not store
-- the document and does not write participation.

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
