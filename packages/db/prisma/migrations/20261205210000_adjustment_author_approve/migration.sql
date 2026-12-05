-- A platform finance user who can open Financial controls may approve a proposal they made.
-- The proposal still posts only when it is approved, and approving posts once.
-- Approving does not create money outside the existing posting command.

ALTER TABLE "app"."financial_adjustments"
  DROP CONSTRAINT "financial_adjustments_decider";

CREATE OR REPLACE FUNCTION "app"."adjustment_approve"(p_actor uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  proposal app.financial_adjustments%ROWTYPE;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  SELECT * INTO proposal
  FROM app.financial_adjustments
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF proposal.status = 'POSTED' THEN
    RETURN app.adjustment_public(proposal.id);
  END IF;
  IF proposal.status <> 'PROPOSED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  IF proposal.kind = 'PREPAID_TOPUP' THEN
    PERFORM app.finance_top_up(
      p_actor, proposal.main_agent_id, proposal.amount_minor, btrim(proposal.currency_code),
      'adjustment-' || proposal.id::text
    );
  ELSIF proposal.kind = 'CREDIT_REPAYMENT' THEN
    PERFORM app.finance_repay(
      p_actor, proposal.remittance_id, proposal.amount_minor, proposal.reference,
      'adjustment-' || proposal.id::text
    );
  ELSE
    PERFORM app.finance_reverse(
      p_actor, proposal.remittance_id, 'adjustment-' || proposal.id::text
    );
  END IF;

  UPDATE app.financial_adjustments
  SET status = 'POSTED', decided_by = p_actor, decided_at = clock_timestamp()
  WHERE id = proposal.id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    proposal.main_agent_id, p_actor, 'adjustment_posted', 'financial_adjustment', proposal.id,
    jsonb_build_object(
      'kind', proposal.kind,
      'status', 'POSTED',
      'amountMinor', proposal.amount_minor,
      'currencyCode', btrim(proposal.currency_code),
      'reference', proposal.reference
    )
  );
  RETURN app.adjustment_public(proposal.id);
END;
$fn$;
