-- The adjustment list stays limited to platform finance and still returns every adjustment.
-- Date and currency are already stored on the row. The records panel can read them from the same payload.

CREATE OR REPLACE FUNCTION "app"."adjustment_public"(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT jsonb_build_object(
    'id', id,
    'mainAgentId', main_agent_id,
    'kind', kind,
    'amountMinor', amount_minor,
    'currencyCode', NULLIF(btrim(currency_code), ''),
    'remittanceId', remittance_id,
    'reference', reference,
    'status', status,
    'proposedBy', proposed_by,
    'decidedBy', decided_by,
    'createdAt', created_at
  )
  FROM app.financial_adjustments
  WHERE id = p_id;
$fn$;
