-- A platform finance user records a prepaid deposit on Funding and it posts then.
-- The receipt stays on the adjustment. Repeating the same request does not post again.
-- A repayment or reversal still stays proposed until it is approved.

CREATE OR REPLACE FUNCTION "app"."adjustment_propose"(
  p_actor uuid,
  p_main uuid,
  p_kind text,
  p_amount bigint,
  p_currency text,
  p_remit uuid,
  p_reference text,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  existing app.financial_adjustments%ROWTYPE;
  created uuid;
  target_id uuid;
  currency char(3);
  normalized_reference text;
  row_status text;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  PERFORM app.finance_assert_active(p_main, NULL, NULL);
  IF p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 200 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  normalized_reference := NULLIF(btrim(p_reference), '');
  IF p_kind = 'PREPAID_TOPUP' THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_remit IS NOT NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
    IF p_reference IS NOT NULL AND normalized_reference IS NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
    IF normalized_reference IS NOT NULL AND length(normalized_reference) > 80 THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_kind = 'CREDIT_REPAYMENT' THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_remit IS NULL OR normalized_reference IS NULL OR length(normalized_reference) = 0 THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_kind = 'REVERSAL' THEN
    IF p_amount IS NOT NULL OR p_remit IS NULL OR normalized_reference IS NOT NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing
  FROM app.financial_adjustments
  WHERE main_agent_id = p_main AND idempotency_key = p_key;
  IF FOUND THEN
    IF existing.kind IS DISTINCT FROM p_kind
      OR existing.amount_minor IS DISTINCT FROM p_amount
      OR existing.remittance_id IS DISTINCT FROM p_remit
      OR existing.reference IS DISTINCT FROM normalized_reference
    THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    target_id := existing.id;
  ELSE
    currency := CASE WHEN p_kind = 'PREPAID_TOPUP' THEN app.finance_enabled_currency(p_currency) ELSE NULL END;
    created := gen_random_uuid();
    INSERT INTO app.financial_adjustments (
      id, main_agent_id, kind, amount_minor, currency_code, remittance_id, reference,
      status, proposed_by, idempotency_key
    ) VALUES (
      created, p_main, p_kind, p_amount, currency, p_remit, normalized_reference,
      'PROPOSED', p_actor, p_key
    );
    INSERT INTO app.audit_events (
      main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
    ) VALUES (
      p_main, p_actor, 'adjustment_proposed', 'financial_adjustment', created,
      jsonb_build_object(
        'kind', p_kind,
        'status', 'PROPOSED',
        'amountMinor', p_amount,
        'currencyCode', btrim(currency),
        'reference', normalized_reference
      )
    );
    target_id := created;
  END IF;

  SELECT status INTO row_status FROM app.financial_adjustments WHERE id = target_id;
  IF p_kind = 'PREPAID_TOPUP' AND row_status = 'PROPOSED' THEN
    SELECT currency_code INTO currency FROM app.financial_adjustments WHERE id = target_id;
    PERFORM app.finance_top_up(
      p_actor, p_main, p_amount, btrim(currency), 'adjustment-' || target_id::text
    );
    UPDATE app.financial_adjustments
    SET status = 'POSTED', decided_by = p_actor, decided_at = clock_timestamp()
    WHERE id = target_id;
    INSERT INTO app.audit_events (
      main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
    ) VALUES (
      p_main, p_actor, 'adjustment_posted', 'financial_adjustment', target_id,
      jsonb_build_object(
        'kind', p_kind,
        'status', 'POSTED',
        'amountMinor', p_amount,
        'currencyCode', btrim(currency),
        'reference', normalized_reference
      )
    );
  END IF;
  RETURN app.adjustment_public(target_id);
END;
$fn$;
