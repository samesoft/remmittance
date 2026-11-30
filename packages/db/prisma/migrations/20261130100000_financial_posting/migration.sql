-- Controlled financial commands. app_runtime may execute these functions and may not
-- write journals, holds, receipts, allocations, ledger accounts, facilities, or caps.
-- A later prisma migrate diff must not drop these functions, triggers, or revokes.

ALTER TYPE "app"."ledger_account_kind" ADD VALUE IF NOT EXISTS 'CLEARING';
ALTER TYPE "app"."journal_entry_kind" ADD VALUE IF NOT EXISTS 'REVERSAL';

ALTER TABLE "app"."funding_holds"
  ADD COLUMN "sub_agent_id" UUID NOT NULL,
  ADD COLUMN "membership_id" UUID NOT NULL;

ALTER TABLE "app"."funding_holds"
  ADD CONSTRAINT "funding_holds_id_main_agent_id_key" UNIQUE ("id", "main_agent_id"),
  ADD CONSTRAINT "funding_holds_remittance_id_key" UNIQUE ("remittance_id");

ALTER TABLE "app"."funding_holds"
  ADD CONSTRAINT "funding_holds_sub_agent_id_main_agent_id_fkey"
    FOREIGN KEY ("sub_agent_id", "main_agent_id")
    REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "funding_holds_membership_id_sub_agent_id_main_agent_id_fkey"
    FOREIGN KEY ("membership_id", "sub_agent_id", "main_agent_id")
    REFERENCES "app"."memberships" ("id", "sub_agent_id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "funding_holds_branch_status_idx"
  ON "app"."funding_holds" ("sub_agent_id", "status");

CREATE INDEX "funding_holds_member_status_idx"
  ON "app"."funding_holds" ("membership_id", "status");

ALTER TABLE "app"."receipt_allocations"
  ADD COLUMN "funding_hold_id" UUID;

ALTER TABLE "app"."receipt_allocations"
  ADD CONSTRAINT "receipt_allocations_receipt_id_key" UNIQUE ("receipt_id"),
  ADD CONSTRAINT "receipt_allocations_funding_hold_id_main_agent_id_fkey"
    FOREIGN KEY ("funding_hold_id", "main_agent_id")
    REFERENCES "app"."funding_holds" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."idempotency_requests"
  ADD COLUMN "response" JSONB;

CREATE FUNCTION "app"."reject_journal_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'journal rows are immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "journal_entries_immutable"
BEFORE UPDATE OR DELETE ON "app"."journal_entries"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_journal_mutation"();

CREATE TRIGGER "journal_lines_immutable"
BEFORE UPDATE OR DELETE ON "app"."journal_lines"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_journal_mutation"();

CREATE FUNCTION "app"."finance_enabled_currency"(p_requested text)
RETURNS char(3)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  enabled char(3);
BEGIN
  SELECT code INTO enabled FROM app.currencies WHERE is_enabled;
  IF enabled IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_requested IS NOT NULL AND btrim(p_requested) <> '' AND btrim(p_requested) <> btrim(enabled) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  RETURN enabled;
END;
$fn$;

CREATE FUNCTION "app"."finance_book"(
  p_main uuid,
  p_currency char(3),
  p_kind text
) RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT COALESCE(SUM(l.debit_minor - l.credit_minor), 0)
  FROM app.journal_lines l
  JOIN app.ledger_accounts a
    ON a.id = l.ledger_account_id
   AND a.main_agent_id = l.main_agent_id
  WHERE a.main_agent_id = p_main
    AND a.currency_code = p_currency
    AND a.kind = p_kind::app.ledger_account_kind;
$fn$;

CREATE FUNCTION "app"."finance_holds"(
  p_main uuid,
  p_currency char(3),
  p_branch uuid,
  p_membership uuid
) RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT COALESCE(SUM(amount_minor), 0)
  FROM app.funding_holds
  WHERE main_agent_id = p_main
    AND currency_code = p_currency
    AND status = 'OPEN'
    AND (p_branch IS NULL OR sub_agent_id = p_branch)
    AND (p_membership IS NULL OR membership_id = p_membership);
$fn$;

CREATE FUNCTION "app"."finance_usage"(
  p_main uuid,
  p_currency char(3),
  p_branch uuid,
  p_membership uuid
) RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT COALESCE(SUM(h.amount_minor), 0)
       - COALESCE((
           SELECT SUM(a.amount_minor)
           FROM app.receipt_allocations a
           JOIN app.funding_holds h2
             ON h2.id = a.funding_hold_id
            AND h2.main_agent_id = a.main_agent_id
           WHERE h2.main_agent_id = p_main
             AND h2.currency_code = p_currency
             AND h2.status = 'CAPTURED'
             AND (p_branch IS NULL OR h2.sub_agent_id = p_branch)
             AND (p_membership IS NULL OR h2.membership_id = p_membership)
         ), 0)
  FROM app.funding_holds h
  WHERE h.main_agent_id = p_main
    AND h.currency_code = p_currency
    AND h.status = 'CAPTURED'
    AND (p_branch IS NULL OR h.sub_agent_id = p_branch)
    AND (p_membership IS NULL OR h.membership_id = p_membership);
$fn$;

CREATE FUNCTION "app"."finance_lock_scope"(
  p_main uuid,
  p_branch uuid,
  p_membership uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM 1 FROM app.main_agents WHERE id = p_main FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM 1 FROM app.funding_facilities WHERE main_agent_id = p_main FOR UPDATE;
  PERFORM 1 FROM app.ledger_accounts WHERE main_agent_id = p_main FOR UPDATE;
  IF p_branch IS NOT NULL THEN
    PERFORM 1 FROM app.sub_agents
      WHERE id = p_branch AND main_agent_id = p_main
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
    END IF;
    PERFORM 1 FROM app.sub_agent_limits WHERE sub_agent_id = p_branch FOR UPDATE;
  END IF;
  IF p_membership IS NOT NULL THEN
    PERFORM 1 FROM app.memberships
      WHERE id = p_membership
        AND main_agent_id = p_main
        AND (p_branch IS NULL OR sub_agent_id = p_branch)
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
    END IF;
    PERFORM 1 FROM app.operator_limits WHERE membership_id = p_membership FOR UPDATE;
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."finance_assert_active"(
  p_main uuid,
  p_branch uuid,
  p_membership uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  stamp timestamptz;
BEGIN
  SELECT deactivated_at INTO stamp FROM app.main_agents WHERE id = p_main;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF stamp IS NOT NULL THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
  END IF;
  IF p_branch IS NOT NULL THEN
    SELECT deactivated_at INTO stamp
    FROM app.sub_agents
    WHERE id = p_branch AND main_agent_id = p_main;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
    END IF;
    IF stamp IS NOT NULL THEN
      RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF p_membership IS NOT NULL THEN
    SELECT m.deactivated_at INTO stamp
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.id = p_membership
      AND m.main_agent_id = p_main
      AND (p_branch IS NULL OR m.sub_agent_id = p_branch)
      AND u.disabled_at IS NULL;
    IF NOT FOUND THEN
      IF EXISTS (
        SELECT 1
        FROM app.memberships m
        JOIN app.app_users u ON u.id = m.app_user_id
        WHERE m.id = p_membership AND u.disabled_at IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
      END IF;
      RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
    END IF;
    IF stamp IS NOT NULL THEN
      RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
    END IF;
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."finance_require_platform"(p_actor uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_FINANCE'
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."finance_account"(
  p_main uuid,
  p_currency char(3),
  p_kind text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  found uuid;
BEGIN
  INSERT INTO app.ledger_accounts (main_agent_id, currency_code, kind)
  VALUES (p_main, p_currency, p_kind::app.ledger_account_kind)
  ON CONFLICT (main_agent_id, currency_code, kind) DO NOTHING;
  SELECT id INTO found
  FROM app.ledger_accounts
  WHERE main_agent_id = p_main
    AND currency_code = p_currency
    AND kind = p_kind::app.ledger_account_kind;
  RETURN found;
END;
$fn$;

CREATE FUNCTION "app"."finance_begin"(p_main uuid, p_key text, p_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  existing_hash text;
  existing_response jsonb;
BEGIN
  IF p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 200 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_main::text || ':' || p_key, 0));
  SELECT request_hash, response
    INTO existing_hash, existing_response
  FROM app.idempotency_requests
  WHERE main_agent_id = p_main
    AND idempotency_key = p_key
  FOR UPDATE;
  IF FOUND THEN
    IF existing_hash <> p_hash OR existing_response IS NULL THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    RETURN existing_response;
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE FUNCTION "app"."finance_finish"(
  p_main uuid,
  p_actor uuid,
  p_key text,
  p_hash text,
  p_action text,
  p_entity_type text,
  p_entity uuid,
  p_response jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  INSERT INTO app.idempotency_requests (
    main_agent_id, idempotency_key, request_hash, response_status, response
  ) VALUES (
    p_main, p_key, p_hash, 200, p_response
  );
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_main, p_actor, p_action, p_entity_type, p_entity, p_response
  );
  RETURN p_response;
END;
$fn$;

CREATE FUNCTION "app"."finance_snapshot"(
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
    'prepaidMinor', prepaid::text,
    'drawnMinor', drawn::text,
    'approvedCreditMinor', approved::text,
    'openHoldsMinor', holds::text,
    'mainAvailableMinor', available::text,
    'branchUsageMinor', branch_usage::text,
    'branchHeadroomMinor', CASE
      WHEN branch_cap IS NULL THEN NULL
      ELSE (branch_cap - branch_usage - branch_holds)::text
    END,
    'operatorUsageMinor', operator_usage::text,
    'operatorHeadroomMinor', CASE
      WHEN operator_cap IS NULL THEN NULL
      ELSE (operator_cap - operator_usage - operator_holds)::text
    END,
    'replayed', false
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_require_room"(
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
  IF FOUND THEN
    room := cap_amount
      - app.finance_usage(p_main, p_currency, p_branch, NULL)
      - app.finance_holds(p_main, p_currency, p_branch, NULL);
    IF room < p_amount THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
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

CREATE FUNCTION "app"."finance_line"(
  p_entry uuid,
  p_main uuid,
  p_account uuid,
  p_debit bigint,
  p_credit bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF p_debit = 0 AND p_credit = 0 THEN
    RETURN;
  END IF;
  INSERT INTO app.journal_lines (
    journal_entry_id, main_agent_id, ledger_account_id, debit_minor, credit_minor
  ) VALUES (
    p_entry, p_main, p_account, p_debit, p_credit
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_top_up"(
  p_actor uuid,
  p_main uuid,
  p_amount bigint,
  p_currency text,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  currency char(3);
  hash text;
  replay jsonb;
  entry_id uuid;
  response jsonb;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  PERFORM app.finance_lock_scope(p_main, NULL, NULL);
  PERFORM app.finance_assert_active(p_main, NULL, NULL);
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  currency := app.finance_enabled_currency(p_currency);
  hash := md5(concat_ws('|', 'top_up', p_actor::text, p_main::text, p_amount::text, btrim(currency)));
  replay := app.finance_begin(p_main, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;

  entry_id := gen_random_uuid();
  INSERT INTO app.journal_entries (
    id, main_agent_id, currency_code, kind, posted_at
  ) VALUES (
    entry_id, p_main, currency, 'PREPAID_TOPUP', clock_timestamp()
  );
  PERFORM app.finance_line(
    entry_id, p_main, app.finance_account(p_main, currency, 'PREPAID'), p_amount, 0
  );
  PERFORM app.finance_line(
    entry_id, p_main, app.finance_account(p_main, currency, 'CLEARING'), 0, p_amount
  );
  response := jsonb_strip_nulls(
    app.finance_snapshot(p_main, NULL, NULL)
    || jsonb_build_object('journalEntryId', entry_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    p_main, p_actor, p_key, hash, 'prepaid_top_up', 'journal_entry', entry_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_set_approved_credit"(
  p_actor uuid,
  p_main uuid,
  p_amount bigint,
  p_currency text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  currency char(3);
  drawn bigint;
  prepaid bigint;
  holds bigint;
  facility_id uuid;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  PERFORM app.finance_lock_scope(p_main, NULL, NULL);
  PERFORM app.finance_assert_active(p_main, NULL, NULL);
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  currency := app.finance_enabled_currency(p_currency);
  drawn := app.finance_book(p_main, currency, 'CREDIT_RECEIVABLE');
  prepaid := app.finance_book(p_main, currency, 'PREPAID');
  holds := app.finance_holds(p_main, currency, NULL, NULL);
  IF p_amount < drawn OR prepaid + p_amount - drawn - holds < 0 THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  INSERT INTO app.funding_facilities (main_agent_id, currency_code, approved_credit_minor)
  VALUES (p_main, currency, p_amount)
  ON CONFLICT (main_agent_id, currency_code)
  DO UPDATE SET approved_credit_minor = EXCLUDED.approved_credit_minor, updated_at = clock_timestamp()
  RETURNING id INTO facility_id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_main, p_actor, 'set_approved_credit', 'funding_facility', facility_id,
    jsonb_build_object('approvedCreditMinor', p_amount::text)
  );
  RETURN jsonb_build_object('id', facility_id);
END;
$fn$;

CREATE FUNCTION "app"."finance_set_branch_cap"(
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
    AND m.role = 'MAIN_ADMIN'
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

CREATE FUNCTION "app"."finance_set_operator_cap"(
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
    AND m.role = 'BRANCH_ADMIN'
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

CREATE FUNCTION "app"."finance_reserve"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  mem_id uuid;
  branch_id uuid;
  currency char(3);
  amount bigint;
  remit_status text;
  remit_currency char(3);
  hash text;
  replay jsonb;
  hold_id uuid;
  response jsonb;
BEGIN
  SELECT main_agent_id INTO main_id FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.id, m.sub_agent_id INTO mem_id, branch_id
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.role = 'OPERATOR'
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM app.finance_lock_scope(main_id, branch_id, mem_id);
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  PERFORM app.finance_assert_active(main_id, branch_id, mem_id);
  SELECT total_debit_minor, status::text, currency_code
    INTO amount, remit_status, remit_currency
  FROM app.remittances
  WHERE id = p_remit;
  currency := app.finance_enabled_currency(NULL);
  hash := md5(concat_ws(
    '|', 'reserve', p_actor::text, main_id::text, p_remit::text, amount::text, btrim(currency)
  ));
  replay := app.finance_begin(main_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF remit_status <> 'DRAFT' OR amount <= 0 OR remit_currency <> currency THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'SEND'
  ) OR EXISTS (
    SELECT 1 FROM app.funding_holds WHERE remittance_id = p_remit
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  PERFORM app.finance_require_room(main_id, currency, branch_id, mem_id, amount);
  INSERT INTO app.funding_holds (
    main_agent_id, sub_agent_id, membership_id, remittance_id,
    currency_code, amount_minor, status, placed_at
  ) VALUES (
    main_id, branch_id, mem_id, p_remit, currency, amount, 'OPEN', clock_timestamp()
  ) RETURNING id INTO hold_id;
  INSERT INTO app.remittance_agent_participations (
    main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
  ) VALUES (
    main_id, p_remit, mem_id, branch_id, 'SEND', clock_timestamp()
  );
  response := jsonb_strip_nulls(
    app.finance_snapshot(main_id, branch_id, mem_id)
    || jsonb_build_object('holdId', hold_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'reserve_funding', 'funding_hold', hold_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_load_hold"(p_remit uuid)
RETURNS app.funding_holds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  located app.funding_holds;
BEGIN
  SELECT * INTO located FROM app.funding_holds WHERE remittance_id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN located;
END;
$fn$;

CREATE FUNCTION "app"."finance_capture"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  operator_user uuid;
  currency char(3);
  hash text;
  replay jsonb;
  prepaid bigint;
  drawn bigint;
  approved bigint;
  prepaid_used bigint;
  credit_used bigint;
  entry_id uuid;
  entry_kind text;
  response jsonb;
  remit_status text;
  hold_id uuid;
BEGIN
  hold := app.finance_load_hold(p_remit);
  SELECT app_user_id INTO operator_user FROM app.memberships WHERE id = hold.membership_id;
  IF operator_user IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  hold_id := hold.id;
  SELECT * INTO hold FROM app.funding_holds WHERE id = hold_id;
  SELECT status::text INTO remit_status FROM app.remittances WHERE id = p_remit;
  currency := hold.currency_code;
  hash := md5(concat_ws(
    '|', 'capture', p_actor::text, hold.main_agent_id::text, p_remit::text, hold.amount_minor::text
  ));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'OPEN' OR remit_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  prepaid := app.finance_book(hold.main_agent_id, currency, 'PREPAID');
  drawn := app.finance_book(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE');
  SELECT approved_credit_minor INTO approved
  FROM app.funding_facilities
  WHERE main_agent_id = hold.main_agent_id AND currency_code = currency;
  IF NOT FOUND THEN
    approved := 0;
  END IF;
  prepaid_used := LEAST(prepaid, hold.amount_minor);
  credit_used := hold.amount_minor - prepaid_used;
  IF credit_used > approved - drawn THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  entry_kind := CASE WHEN prepaid_used > 0 THEN 'TRANSFER_DEBIT' ELSE 'CREDIT_DRAW' END;
  entry_id := gen_random_uuid();
  INSERT INTO app.journal_entries (
    id, main_agent_id, currency_code, kind, remittance_id, posted_at
  ) VALUES (
    entry_id, hold.main_agent_id, currency, entry_kind::app.journal_entry_kind, p_remit, clock_timestamp()
  );
  IF prepaid_used > 0 THEN
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CLEARING'), prepaid_used, 0
    );
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'PREPAID'), 0, prepaid_used
    );
  END IF;
  IF credit_used > 0 THEN
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE'), credit_used, 0
    );
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CLEARING'), 0, credit_used
    );
  END IF;
  UPDATE app.funding_holds SET status = 'CAPTURED' WHERE id = hold.id;
  UPDATE app.remittances SET status = 'FUNDED', updated_at = clock_timestamp() WHERE id = p_remit;
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'journalEntryId', entry_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'capture_funding', 'journal_entry', entry_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_release"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  operator_user uuid;
  hash text;
  replay jsonb;
  response jsonb;
BEGIN
  hold := app.finance_load_hold(p_remit);
  SELECT app_user_id INTO operator_user FROM app.memberships WHERE id = hold.membership_id;
  IF operator_user IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  SELECT * INTO hold FROM app.funding_holds WHERE remittance_id = p_remit;
  hash := md5(concat_ws('|', 'release', p_actor::text, hold.main_agent_id::text, p_remit::text));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'OPEN' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  UPDATE app.funding_holds
  SET status = 'RELEASED', released_at = clock_timestamp()
  WHERE id = hold.id;
  UPDATE app.remittances SET status = 'CANCELLED', updated_at = clock_timestamp() WHERE id = p_remit;
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'release_funding', 'funding_hold', hold.id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_payout"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  operator_user uuid;
  remit_status text;
  hash text;
  replay jsonb;
  response jsonb;
BEGIN
  hold := app.finance_load_hold(p_remit);
  SELECT app_user_id INTO operator_user FROM app.memberships WHERE id = hold.membership_id;
  IF operator_user IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  SELECT * INTO hold FROM app.funding_holds WHERE remittance_id = p_remit;
  SELECT status::text INTO remit_status FROM app.remittances WHERE id = p_remit;
  hash := md5(concat_ws('|', 'payout', p_actor::text, hold.main_agent_id::text, p_remit::text));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'CAPTURED' OR remit_status <> 'FUNDED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  UPDATE app.remittances SET status = 'PAID', updated_at = clock_timestamp() WHERE id = p_remit;
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'record_payout', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_reverse"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  operator_user uuid;
  remit_status text;
  hash text;
  replay jsonb;
  capture_id uuid;
  entry_id uuid;
  response jsonb;
BEGIN
  hold := app.finance_load_hold(p_remit);
  SELECT app_user_id INTO operator_user FROM app.memberships WHERE id = hold.membership_id;
  SELECT status::text INTO remit_status FROM app.remittances WHERE id = p_remit;
  IF NOT (
    (operator_user = p_actor AND remit_status IS DISTINCT FROM 'PAID')
    OR EXISTS (
      SELECT 1
      FROM app.platform_grants g
      JOIN app.app_users u ON u.id = g.app_user_id
      WHERE g.app_user_id = p_actor
        AND g.role = 'PLATFORM_FINANCE'
        AND u.disabled_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  SELECT * INTO hold FROM app.funding_holds WHERE remittance_id = p_remit;
  SELECT status::text INTO remit_status FROM app.remittances WHERE id = p_remit;
  hash := md5(concat_ws('|', 'reverse', p_actor::text, hold.main_agent_id::text, p_remit::text));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'CAPTURED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF operator_user = p_actor
     AND remit_status = 'PAID'
     AND NOT EXISTS (
       SELECT 1 FROM app.platform_grants
       WHERE app_user_id = p_actor AND role = 'PLATFORM_FINANCE'
     ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.receipt_allocations WHERE funding_hold_id = hold.id
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  SELECT id INTO capture_id
  FROM app.journal_entries
  WHERE remittance_id = p_remit
    AND main_agent_id = hold.main_agent_id
    AND kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
  ORDER BY posted_at DESC
  LIMIT 1;
  IF capture_id IS NULL THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  entry_id := gen_random_uuid();
  INSERT INTO app.journal_entries (
    id, main_agent_id, currency_code, kind, remittance_id, posted_at
  ) VALUES (
    entry_id, hold.main_agent_id, hold.currency_code, 'REVERSAL', p_remit, clock_timestamp()
  );
  INSERT INTO app.journal_lines (
    journal_entry_id, main_agent_id, ledger_account_id, debit_minor, credit_minor
  )
  SELECT entry_id, main_agent_id, ledger_account_id, credit_minor, debit_minor
  FROM app.journal_lines
  WHERE journal_entry_id = capture_id;
  UPDATE app.funding_holds
  SET status = 'RELEASED', released_at = clock_timestamp()
  WHERE id = hold.id;
  UPDATE app.remittances SET status = 'CANCELLED', updated_at = clock_timestamp() WHERE id = p_remit;
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'journalEntryId', entry_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'reverse_funding', 'journal_entry', entry_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."finance_repay"(
  p_actor uuid,
  p_remit uuid,
  p_amount bigint,
  p_reference text,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  currency char(3);
  drawn bigint;
  remaining bigint;
  hash text;
  replay jsonb;
  receipt_id uuid;
  entry_id uuid;
  response jsonb;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  hold := app.finance_load_hold(p_remit);
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, NULL);
  SELECT * INTO hold FROM app.funding_holds WHERE remittance_id = p_remit;
  IF p_amount IS NULL OR p_amount <= 0 OR p_reference IS NULL OR length(btrim(p_reference)) = 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  hash := md5(concat_ws(
    '|', 'repay', p_actor::text, hold.main_agent_id::text, p_remit::text, p_amount::text, btrim(p_reference)
  ));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'CAPTURED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  currency := hold.currency_code;
  drawn := app.finance_book(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE');
  SELECT hold.amount_minor - COALESCE(SUM(amount_minor), 0) INTO remaining
  FROM app.receipt_allocations
  WHERE funding_hold_id = hold.id;
  IF p_amount > remaining OR p_amount > drawn THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.receipts
    WHERE main_agent_id = hold.main_agent_id AND reference = btrim(p_reference)
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  INSERT INTO app.receipts (
    main_agent_id, currency_code, amount_minor, reference, received_at
  ) VALUES (
    hold.main_agent_id, currency, p_amount, btrim(p_reference), clock_timestamp()
  ) RETURNING id INTO receipt_id;
  entry_id := gen_random_uuid();
  INSERT INTO app.journal_entries (
    id, main_agent_id, currency_code, kind, remittance_id, receipt_id, posted_at
  ) VALUES (
    entry_id, hold.main_agent_id, currency, 'CREDIT_REPAYMENT', p_remit, receipt_id, clock_timestamp()
  );
  PERFORM app.finance_line(
    entry_id, hold.main_agent_id,
    app.finance_account(hold.main_agent_id, currency, 'CLEARING'), p_amount, 0
  );
  PERFORM app.finance_line(
    entry_id, hold.main_agent_id,
    app.finance_account(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE'), 0, p_amount
  );
  INSERT INTO app.receipt_allocations (
    main_agent_id, receipt_id, journal_entry_id, funding_hold_id, amount_minor
  ) VALUES (
    hold.main_agent_id, receipt_id, entry_id, hold.id, p_amount
  );
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'journalEntryId', entry_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'repay_credit', 'receipt', receipt_id, response
  );
END;
$fn$;

REVOKE ALL ON FUNCTION app.finance_enabled_currency(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_book(uuid, character(3), text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_holds(uuid, character(3), uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_usage(uuid, character(3), uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_lock_scope(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_assert_active(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_require_platform(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_account(uuid, character(3), text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_begin(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_finish(uuid, uuid, text, text, text, text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_require_room(uuid, character(3), uuid, uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_line(uuid, uuid, uuid, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_load_hold(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reject_journal_mutation() FROM PUBLIC;

REVOKE ALL ON FUNCTION app.finance_top_up(uuid, uuid, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_set_approved_credit(uuid, uuid, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_set_branch_cap(uuid, uuid, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_set_operator_cap(uuid, uuid, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_reserve(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_capture(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_release(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_payout(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_reverse(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_repay(uuid, uuid, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.finance_snapshot(uuid, uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.finance_top_up(uuid, uuid, bigint, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_set_approved_credit(uuid, uuid, bigint, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_set_branch_cap(uuid, uuid, bigint, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_set_operator_cap(uuid, uuid, bigint, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_reserve(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_capture(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_release(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_payout(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_reverse(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_repay(uuid, uuid, bigint, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_snapshot(uuid, uuid, uuid) TO app_runtime;

REVOKE INSERT, UPDATE, DELETE ON
  app.journal_entries,
  app.journal_lines,
  app.funding_holds,
  app.receipts,
  app.receipt_allocations,
  app.ledger_accounts,
  app.funding_facilities,
  app.sub_agent_limits,
  app.operator_limits
FROM app_runtime;
