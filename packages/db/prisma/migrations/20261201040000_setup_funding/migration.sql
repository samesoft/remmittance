-- Setup funding uses the existing posting commands.
-- A missing branch cap cannot spend. A zero cap is an intentional ceiling.
-- A prepaid deposit may carry a receipt reference and still posts only when a
-- different platform-finance user approves the adjustment.

ALTER TABLE "app"."financial_adjustments"
  DROP CONSTRAINT "financial_adjustments_shape";

ALTER TABLE "app"."financial_adjustments"
  ADD CONSTRAINT "financial_adjustments_shape"
  CHECK (
    (
      "kind" = 'PREPAID_TOPUP'
      AND "amount_minor" > 0
      AND "remittance_id" IS NULL
      AND ("reference" IS NULL OR char_length(btrim("reference")) BETWEEN 1 AND 80)
    )
    OR (
      "kind" = 'CREDIT_REPAYMENT'
      AND "amount_minor" > 0
      AND "remittance_id" IS NOT NULL
      AND "reference" IS NOT NULL
    )
    OR (
      "kind" = 'REVERSAL'
      AND "amount_minor" IS NULL
      AND "remittance_id" IS NOT NULL
      AND "reference" IS NULL
    )
  );

CREATE OR REPLACE FUNCTION "app"."finance_snapshot"(
  p_main uuid,
  p_branch uuid,
  p_membership uuid
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  currency char(3);
  approved bigint;
  prepaid bigint;
  drawn bigint;
  holds bigint;
  available bigint;
  branch_cap bigint;
  branch_usage bigint;
  branch_holds bigint;
  operator_cap bigint;
  operator_usage bigint;
  operator_holds bigint;
BEGIN
  currency := app.finance_enabled_currency(NULL);
  SELECT approved_credit_minor INTO approved
  FROM app.funding_facilities
  WHERE main_agent_id = p_main AND currency_code = currency;
  IF NOT FOUND THEN
    approved := 0;
  END IF;
  prepaid := app.finance_book(p_main, currency, 'PREPAID');
  drawn := app.finance_book(p_main, currency, 'CREDIT_RECEIVABLE');
  holds := app.finance_holds(p_main, currency, NULL, NULL);
  available := prepaid + approved - drawn - holds;

  IF p_branch IS NULL THEN
    branch_cap := NULL;
    branch_usage := NULL;
    branch_holds := NULL;
  ELSE
    SELECT cap_minor INTO branch_cap
    FROM app.sub_agent_limits
    WHERE sub_agent_id = p_branch AND currency_code = currency;
    IF NOT FOUND THEN
      branch_cap := NULL;
    END IF;
    branch_usage := app.finance_usage(p_main, currency, p_branch, NULL);
    branch_holds := app.finance_holds(p_main, currency, p_branch, NULL);
  END IF;

  IF p_membership IS NULL THEN
    operator_cap := NULL;
    operator_usage := NULL;
    operator_holds := NULL;
  ELSE
    SELECT cap_minor INTO operator_cap
    FROM app.operator_limits
    WHERE membership_id = p_membership AND currency_code = currency;
    IF NOT FOUND THEN
      operator_cap := NULL;
    END IF;
    operator_usage := app.finance_usage(p_main, currency, NULL, p_membership);
    operator_holds := app.finance_holds(p_main, currency, NULL, p_membership);
  END IF;

  RETURN jsonb_build_object(
    'currencyCode', btrim(currency),
    'prepaidMinor', prepaid::text,
    'drawnMinor', drawn::text,
    'approvedCreditMinor', approved::text,
    'openHoldsMinor', holds::text,
    'mainAvailableMinor', available::text,
    'branchCapMinor', branch_cap::text,
    'branchUsageMinor', branch_usage::text,
    'branchHoldsMinor', branch_holds::text,
    'branchHeadroomMinor', CASE
      WHEN branch_cap IS NULL THEN NULL
      ELSE (branch_cap - branch_usage - branch_holds)::text
    END,
    'operatorCapMinor', operator_cap::text,
    'operatorUsageMinor', operator_usage::text,
    'operatorHoldsMinor', operator_holds::text,
    'operatorHeadroomMinor', CASE
      WHEN operator_cap IS NULL THEN NULL
      ELSE (operator_cap - operator_usage - operator_holds)::text
    END,
    'replayed', false
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."finance_require_room"(
  p_main uuid,
  p_currency char(3),
  p_branch uuid,
  p_membership uuid,
  p_amount bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  approved bigint;
  available bigint;
  cap_amount bigint;
  room bigint;
BEGIN
  SELECT approved_credit_minor INTO approved
  FROM app.funding_facilities
  WHERE main_agent_id = p_main AND currency_code = p_currency;
  IF NOT FOUND THEN
    approved := 0;
  END IF;
  available := app.finance_book(p_main, p_currency, 'PREPAID')
    + approved
    - app.finance_book(p_main, p_currency, 'CREDIT_RECEIVABLE')
    - app.finance_holds(p_main, p_currency, NULL, NULL);
  IF available < p_amount THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  SELECT cap_minor INTO cap_amount
  FROM app.sub_agent_limits
  WHERE sub_agent_id = p_branch AND currency_code = p_currency;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  room := cap_amount
    - app.finance_usage(p_main, p_currency, p_branch, NULL)
    - app.finance_holds(p_main, p_currency, p_branch, NULL);
  IF room < p_amount THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  SELECT cap_minor INTO cap_amount
  FROM app.operator_limits
  WHERE membership_id = p_membership AND currency_code = p_currency;
  IF FOUND THEN
    room := cap_amount
      - app.finance_usage(p_main, p_currency, NULL, p_membership)
      - app.finance_holds(p_main, p_currency, NULL, p_membership);
    IF room < p_amount THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
  END IF;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."finance_set_branch_cap"(
  p_actor uuid,
  p_branch uuid,
  p_amount bigint,
  p_currency text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  admin_id uuid;
  admin_inactive timestamptz;
  admin_disabled timestamptz;
  currency char(3);
  usage_amount bigint;
  hold_amount bigint;
  limit_id uuid;
BEGIN
  SELECT main_agent_id INTO main_id FROM app.sub_agents WHERE id = p_branch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.id, m.deactivated_at, u.disabled_at
    INTO admin_id, admin_inactive, admin_disabled
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
  LIMIT 1;
  IF admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(main_id, p_branch, NULL);
  PERFORM app.finance_assert_active(main_id, p_branch, NULL);
  IF admin_inactive IS NOT NULL OR admin_disabled IS NOT NULL THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  currency := app.finance_enabled_currency(p_currency);
  usage_amount := app.finance_usage(main_id, currency, p_branch, NULL);
  hold_amount := app.finance_holds(main_id, currency, p_branch, NULL);
  IF p_amount < usage_amount + hold_amount THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.operator_limits
    WHERE sub_agent_id = p_branch
      AND currency_code = currency
      AND cap_minor > p_amount
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor)
  VALUES (main_id, p_branch, currency, p_amount)
  ON CONFLICT (sub_agent_id, currency_code)
  DO UPDATE SET cap_minor = EXCLUDED.cap_minor, updated_at = clock_timestamp()
  RETURNING id INTO limit_id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'set_branch_cap', 'sub_agent_limit', limit_id,
    jsonb_build_object('capMinor', p_amount::text)
  );
  RETURN jsonb_build_object('id', limit_id);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."finance_set_operator_cap"(
  p_actor uuid,
  p_membership uuid,
  p_amount bigint,
  p_currency text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  branch_id uuid;
  member_role text;
  admin_id uuid;
  admin_inactive timestamptz;
  admin_disabled timestamptz;
  currency char(3);
  branch_cap bigint;
  usage_amount bigint;
  hold_amount bigint;
  limit_id uuid;
BEGIN
  SELECT main_agent_id, sub_agent_id, role::text
    INTO main_id, branch_id, member_role
  FROM app.memberships
  WHERE id = p_membership;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF member_role <> 'OPERATOR' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT m.id, m.deactivated_at, u.disabled_at
    INTO admin_id, admin_inactive, admin_disabled
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.sub_agent_id = branch_id
    AND m.role IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN')
  LIMIT 1;
  IF admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(main_id, branch_id, p_membership);
  PERFORM app.finance_assert_active(main_id, branch_id, p_membership);
  IF admin_inactive IS NOT NULL OR admin_disabled IS NOT NULL THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  currency := app.finance_enabled_currency(p_currency);
  SELECT cap_minor INTO branch_cap
  FROM app.sub_agent_limits
  WHERE sub_agent_id = branch_id AND currency_code = currency;
  IF FOUND AND p_amount > branch_cap THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  usage_amount := app.finance_usage(main_id, currency, NULL, p_membership);
  hold_amount := app.finance_holds(main_id, currency, NULL, p_membership);
  IF p_amount < usage_amount + hold_amount THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  INSERT INTO app.operator_limits (
    main_agent_id, sub_agent_id, membership_id, currency_code, cap_minor
  ) VALUES (
    main_id, branch_id, p_membership, currency, p_amount
  )
  ON CONFLICT (membership_id, currency_code)
  DO UPDATE SET cap_minor = EXCLUDED.cap_minor, updated_at = clock_timestamp()
  RETURNING id INTO limit_id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'set_operator_cap', 'operator_limit', limit_id,
    jsonb_build_object('capMinor', p_amount::text)
  );
  RETURN jsonb_build_object('id', limit_id);
END;
$fn$;

CREATE FUNCTION "app"."finance_clear_operator_cap"(
  p_actor uuid,
  p_membership uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  branch_id uuid;
  member_role text;
  admin_id uuid;
  admin_inactive timestamptz;
  admin_disabled timestamptz;
BEGIN
  SELECT main_agent_id, sub_agent_id, role::text
    INTO main_id, branch_id, member_role
  FROM app.memberships
  WHERE id = p_membership;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF member_role <> 'OPERATOR' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT m.id, m.deactivated_at, u.disabled_at
    INTO admin_id, admin_inactive, admin_disabled
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.sub_agent_id = branch_id
    AND m.role IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN')
  LIMIT 1;
  IF admin_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(main_id, branch_id, p_membership);
  PERFORM app.finance_assert_active(main_id, branch_id, p_membership);
  IF admin_inactive IS NOT NULL OR admin_disabled IS NOT NULL THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM app.operator_limits WHERE membership_id = p_membership;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    main_id, p_actor, 'clear_operator_cap', 'membership', p_membership,
    jsonb_build_object('operatorCap', 'none')
  );
  RETURN jsonb_build_object('cleared', true);
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."finance_clear_operator_cap"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."finance_clear_operator_cap"(uuid, uuid) TO app_runtime;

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
  currency char(3);
  normalized_reference text;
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
    RETURN app.adjustment_public(existing.id);
  END IF;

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
  RETURN app.adjustment_public(created);
END;
$fn$;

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
  IF proposal.proposed_by = p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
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
