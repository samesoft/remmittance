-- Branch spending limits are shares of the funding the main agent was given.
-- Their sum cannot exceed prepaid plus approved credit.
-- A share does not create money or set a private balance aside.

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
  assigned bigint;
  given bigint;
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
  SELECT COALESCE(SUM(cap_minor), 0) INTO assigned
  FROM app.sub_agent_limits
  WHERE main_agent_id = p_main AND currency_code = currency;
  given := prepaid + approved;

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
    'givenMinor', given::text,
    'assignedCapsMinor', assigned::text,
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
  assigned bigint;
  given bigint;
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
  SELECT COALESCE(SUM(cap_minor), 0) INTO assigned
  FROM app.sub_agent_limits
  WHERE main_agent_id = main_id
    AND currency_code = currency
    AND sub_agent_id <> p_branch;
  SELECT approved_credit_minor INTO given
  FROM app.funding_facilities
  WHERE main_agent_id = main_id AND currency_code = currency;
  IF NOT FOUND THEN
    given := 0;
  END IF;
  given := given + app.finance_book(main_id, currency, 'PREPAID');
  IF assigned + p_amount > given THEN
    RAISE EXCEPTION 'over_allocation' USING ERRCODE = 'P0001';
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
