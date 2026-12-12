-- A platform administrator can empty transaction tables together so a test
-- starts from an empty ledger. Reference tables stay. The names match
-- transactionTableNames in packages/contracts/src/table-kinds.ts.
-- TRUNCATE is required because row delete triggers reject journal, usage,
-- and compliance deletes. One statement covers foreign keys inside the set.
-- A reference table that points at the set stops the reset. Nothing cascades.

CREATE FUNCTION "app"."transaction_table_names"()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT ARRAY[
    'audit_events',
    'compliance_case_events',
    'compliance_cases',
    'completed_send_facts',
    'customer_intake_answers',
    'customer_intake_browser_sessions',
    'customer_intake_invitations',
    'customer_intake_sessions',
    'destination_country_reviews',
    'financial_adjustments',
    'funding_holds',
    'idempotency_requests',
    'intake_document_captures',
    'intake_extraction_fields',
    'journal_entries',
    'journal_lines',
    'outbox_events',
    'payout_otp_challenges',
    'provider_events',
    'receipt_allocations',
    'receipts',
    'remittance_agent_participations',
    'remittances',
    'sender_limit_evaluations',
    'sender_usage_entries',
    'sender_usage_months',
    'transfer_commission_lines',
    'transfer_quotes',
    'transfer_receipt_issues'
  ]::text[];
$fn$;

CREATE FUNCTION "app"."reset_transaction_tables"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  existing text[];
  blocked text;
  statement text;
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

  SELECT COALESCE(array_agg(c.relname ORDER BY c.relname), ARRAY[]::text[])
  INTO existing
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app'
    AND c.relkind = 'r'
    AND c.relname = ANY (app.transaction_table_names());

  IF existing IS NULL OR cardinality(existing) = 0 THEN
    RAISE EXCEPTION 'not_ready' USING ERRCODE = '55000';
  END IF;

  SELECT c.relname
  INTO blocked
  FROM pg_catalog.pg_constraint fk
  JOIN pg_catalog.pg_class c ON c.oid = fk.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_class ref ON ref.oid = fk.confrelid
  JOIN pg_catalog.pg_namespace rn ON rn.oid = ref.relnamespace
  WHERE fk.contype = 'f'
    AND rn.nspname = 'app'
    AND ref.relname = ANY (existing)
    AND NOT (n.nspname = 'app' AND c.relname = ANY (existing))
  LIMIT 1;

  IF blocked IS NOT NULL THEN
    RAISE EXCEPTION 'blocked:%', blocked USING ERRCODE = '23503';
  END IF;

  SELECT format('TRUNCATE TABLE %s RESTART IDENTITY', string_agg(format('app.%I', relname), ', ' ORDER BY relname))
  INTO statement
  FROM unnest(existing) AS relname;

  EXECUTE statement;

  INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_actor,
    'transaction_tables_reset',
    'database_table',
    pg_catalog.gen_random_uuid(),
    jsonb_build_object('tables', to_jsonb(existing), 'actorId', p_actor)
  );

  RETURN jsonb_build_object('tables', to_jsonb(existing));
END;
$fn$;

REVOKE ALL ON FUNCTION app.transaction_table_names() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reset_transaction_tables(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reset_transaction_tables(uuid) TO app_runtime;
