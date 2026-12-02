-- Country policies can require review or block at the counter.
-- The monthly total is still the existing reserved principal. This does not add a second calculator.
-- A missing policy stays blocked. An exact match uses the configured exact-limit action.
-- Defaults keep an exact match passing and any excess in compliance review.

ALTER TABLE "app"."sending_rule_versions"
  ADD COLUMN "exact_limit_action" text NOT NULL DEFAULT 'CONTINUE',
  ADD COLUMN "excess_policy" text NOT NULL DEFAULT 'REVIEW_ANY_EXCESS',
  ADD COLUMN "jurisdiction_basis" text NOT NULL DEFAULT 'SENDER_RESIDENCE',
  ADD CONSTRAINT "sending_rule_versions_exact_action"
    CHECK ("exact_limit_action" IN ('CONTINUE', 'REQUIRE_APPROVAL', 'BLOCK_AT_COUNTER')),
  ADD CONSTRAINT "sending_rule_versions_excess_policy"
    CHECK ("excess_policy" IN ('REVIEW_ANY_EXCESS', 'BLOCK_ANY_EXCESS', 'BANDS')),
  ADD CONSTRAINT "sending_rule_versions_jurisdiction"
    CHECK ("jurisdiction_basis" = 'SENDER_RESIDENCE');

CREATE TABLE "app"."sending_rule_excess_bands" (
  "rule_id" UUID NOT NULL,
  "sort_order" integer NOT NULL,
  "from_exclusive_minor" bigint NOT NULL,
  "to_inclusive_minor" bigint,
  "action" text NOT NULL,
  CONSTRAINT "sending_rule_excess_bands_pkey" PRIMARY KEY ("rule_id", "sort_order"),
  CONSTRAINT "sending_rule_excess_bands_rule_fkey"
    FOREIGN KEY ("rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sending_rule_excess_bands_from" CHECK ("from_exclusive_minor" >= 0),
  CONSTRAINT "sending_rule_excess_bands_to"
    CHECK ("to_inclusive_minor" IS NULL OR "to_inclusive_minor" > "from_exclusive_minor"),
  CONSTRAINT "sending_rule_excess_bands_action"
    CHECK ("action" IN ('REQUIRE_APPROVAL', 'BLOCK_AT_COUNTER'))
);

ALTER TABLE "app"."sender_limit_evaluations"
  ADD COLUMN "decision" text,
  ADD CONSTRAINT "sender_limit_evaluations_decision"
    CHECK ("decision" IS NULL OR "decision" IN ('CONTINUE', 'REQUIRE_APPROVAL', 'BLOCK_AT_COUNTER'));

CREATE FUNCTION "app"."sender_month_prior"(p_main uuid, p_sender uuid, p_month date, p_exclude uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT COALESCE(SUM(entry.principal_minor), 0)
  FROM app.sender_usage_entries AS entry
  JOIN app.sender_usage_months AS month ON month.id = entry.usage_month_id
  WHERE month.main_agent_id = p_main
    AND month.sender_customer_id = p_sender
    AND month.month_start = p_month
    AND entry.status = 'RESERVED'
    AND (p_exclude IS NULL OR entry.remittance_id <> p_exclude)
$$;

CREATE FUNCTION "app"."sender_limit_action"(
  p_rule uuid,
  p_projected bigint,
  p_country_allowance bigint,
  p_individual_allowance bigint,
  p_single_exceeded boolean
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  policy text;
  exact_action text;
  excess bigint;
  band_action text;
  country_decision text := 'CONTINUE';
BEGIN
  IF p_country_allowance IS NOT NULL AND p_rule IS NOT NULL THEN
    SELECT excess_policy, exact_limit_action INTO policy, exact_action
    FROM app.sending_rule_versions WHERE id = p_rule;
    IF p_projected = p_country_allowance THEN
      country_decision := COALESCE(exact_action, 'CONTINUE');
    ELSIF p_projected > p_country_allowance THEN
      excess := p_projected - p_country_allowance;
      IF policy = 'BLOCK_ANY_EXCESS' THEN
        country_decision := 'BLOCK_AT_COUNTER';
      ELSIF policy = 'BANDS' THEN
        SELECT action INTO band_action
        FROM app.sending_rule_excess_bands
        WHERE rule_id = p_rule
          AND excess > from_exclusive_minor
          AND (to_inclusive_minor IS NULL OR excess <= to_inclusive_minor)
        ORDER BY from_exclusive_minor
        LIMIT 1;
        country_decision := COALESCE(band_action, 'BLOCK_AT_COUNTER');
      ELSE
        country_decision := 'REQUIRE_APPROVAL';
      END IF;
    END IF;
  END IF;

  IF country_decision = 'BLOCK_AT_COUNTER' THEN
    RETURN 'BLOCK_AT_COUNTER';
  END IF;
  IF p_single_exceeded
     OR country_decision = 'REQUIRE_APPROVAL'
     OR (p_individual_allowance IS NOT NULL AND p_projected > p_individual_allowance) THEN
    RETURN 'REQUIRE_APPROVAL';
  END IF;
  RETURN 'CONTINUE';
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."sender_limit_measure"(p_remit uuid, p_exclude boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit app.remittances;
  sender app.customers;
  tenant_currency char(3);
  tenant_zone text;
  as_of date;
  usage_month date;
  month_id uuid;
  prior bigint;
  country_rule app.sending_rule_versions;
  region_rule app.sending_rule_versions;
  single_rule app.sending_rule_versions;
  monthly_rule app.sending_rule_versions;
  indiv app.customer_sending_limits;
  single_amount bigint;
  monthly_amount bigint;
  individual_amount bigint;
  single_missing boolean := false;
  monthly_missing boolean := false;
  triggers text[] := ARRAY[]::text[];
  outcome text;
  decision text;
  source text := 'REGIONAL';
  projected bigint;
  single_exceeded boolean;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT * INTO sender FROM app.customers WHERE id = remit.sender_customer_id;
  SELECT sending_currency_code, compliance_timezone
    INTO tenant_currency, tenant_zone
  FROM app.main_agents WHERE id = remit.main_agent_id;

  IF remit.purpose_code IS NULL OR remit.purpose_label IS NULL
     OR (remit.purpose_code = 'OTHER' AND (remit.purpose_explanation IS NULL OR btrim(remit.purpose_explanation) = '')) THEN
    RAISE EXCEPTION 'invalid purpose' USING ERRCODE = 'P0001';
  END IF;
  IF sender.residence_country IS NULL
     OR tenant_currency IS NULL
     OR tenant_zone IS NULL
     OR btrim(remit.currency_code) IS DISTINCT FROM btrim(tenant_currency) THEN
    RAISE EXCEPTION 'conflict missing_configuration' USING ERRCODE = '23514';
  END IF;

  as_of := (timezone(tenant_zone, clock_timestamp()))::date;
  usage_month := date_trunc('month', as_of)::date;

  SELECT * INTO country_rule
  FROM app.sending_rule_versions
  WHERE main_agent_id = remit.main_agent_id
    AND btrim(scope_country) = btrim(sender.residence_country)
    AND scope_region IS NULL
    AND status = 'PUBLISHED'
    AND effective_on <= as_of
  ORDER BY effective_on DESC
  LIMIT 1;
  IF sender.residence_region IS NOT NULL THEN
    SELECT * INTO region_rule
    FROM app.sending_rule_versions
    WHERE main_agent_id = remit.main_agent_id
      AND btrim(scope_country) = btrim(sender.residence_country)
      AND scope_region = sender.residence_region
      AND status = 'PUBLISHED'
      AND effective_on <= as_of
    ORDER BY effective_on DESC
    LIMIT 1;
  END IF;

  IF region_rule.id IS NOT NULL AND region_rule.single_mode = 'SET_AMOUNT' THEN
    single_rule := region_rule;
    single_amount := region_rule.single_amount_minor;
  ELSIF region_rule.id IS NOT NULL AND region_rule.single_mode = 'NO_THRESHOLD' THEN
    single_rule := region_rule;
    single_amount := NULL;
  ELSIF country_rule.id IS NULL OR country_rule.single_mode NOT IN ('SET_AMOUNT', 'NO_THRESHOLD') THEN
    single_missing := true;
  ELSE
    single_rule := country_rule;
    single_amount := CASE WHEN country_rule.single_mode = 'SET_AMOUNT' THEN country_rule.single_amount_minor ELSE NULL END;
  END IF;

  IF region_rule.id IS NOT NULL AND region_rule.monthly_mode = 'SET_AMOUNT' THEN
    monthly_rule := region_rule;
    monthly_amount := region_rule.monthly_amount_minor;
  ELSIF region_rule.id IS NOT NULL AND region_rule.monthly_mode = 'NO_THRESHOLD' THEN
    monthly_rule := region_rule;
    monthly_amount := NULL;
  ELSIF country_rule.id IS NULL OR country_rule.monthly_mode NOT IN ('SET_AMOUNT', 'NO_THRESHOLD') THEN
    monthly_missing := true;
  ELSE
    monthly_rule := country_rule;
    monthly_amount := CASE WHEN country_rule.monthly_mode = 'SET_AMOUNT' THEN country_rule.monthly_amount_minor ELSE NULL END;
  END IF;

  IF single_missing OR monthly_missing THEN
    RAISE EXCEPTION 'conflict missing_configuration' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO indiv
  FROM app.customer_sending_limits
  WHERE customer_id = sender.id
    AND status = 'PUBLISHED'
    AND effective_on <= as_of
    AND (expires_on IS NULL OR expires_on > as_of)
  ORDER BY effective_on DESC
  LIMIT 1;
  IF indiv.id IS NOT NULL AND indiv.single_mode = 'SET_AMOUNT' THEN
    single_amount := CASE
      WHEN single_amount IS NULL THEN indiv.single_amount_minor
      ELSE LEAST(single_amount, indiv.single_amount_minor)
    END;
  END IF;
  IF indiv.id IS NOT NULL AND indiv.monthly_mode = 'SET_AMOUNT' THEN
    individual_amount := indiv.monthly_amount_minor;
    monthly_amount := CASE
      WHEN monthly_amount IS NULL THEN indiv.monthly_amount_minor
      ELSE LEAST(monthly_amount, indiv.monthly_amount_minor)
    END;
  END IF;

  INSERT INTO app.sender_usage_months (main_agent_id, sender_customer_id, month_start)
  VALUES (remit.main_agent_id, sender.id, usage_month)
  ON CONFLICT (main_agent_id, sender_customer_id, month_start) DO NOTHING;
  SELECT id INTO month_id
  FROM app.sender_usage_months
  WHERE main_agent_id = remit.main_agent_id
    AND sender_customer_id = sender.id
    AND month_start = usage_month
  FOR UPDATE;
  prior := app.sender_month_prior(
    remit.main_agent_id,
    sender.id,
    usage_month,
    CASE WHEN p_exclude THEN p_remit ELSE NULL END
  );
  projected := prior + remit.source_amount_minor;
  single_exceeded := single_amount IS NOT NULL AND remit.source_amount_minor > single_amount;
  decision := app.sender_limit_action(
    monthly_rule.id,
    projected,
    CASE WHEN monthly_rule.monthly_mode = 'SET_AMOUNT' THEN monthly_rule.monthly_amount_minor ELSE NULL END,
    individual_amount,
    single_exceeded
  );

  IF single_exceeded THEN
    triggers := array_append(triggers, 'SINGLE');
  END IF;
  IF decision <> 'CONTINUE' AND monthly_amount IS NOT NULL AND projected >= monthly_amount THEN
    triggers := array_append(triggers, 'MONTHLY');
  END IF;
  outcome := CASE WHEN decision = 'CONTINUE' THEN 'PASS' ELSE 'PENDING_COMPLIANCE' END;

  IF region_rule.id IS NULL THEN
    region_rule := country_rule;
  END IF;
  IF 'MONTHLY' = ANY(triggers)
     AND indiv.id IS NOT NULL
     AND indiv.monthly_mode = 'SET_AMOUNT'
     AND monthly_amount = indiv.monthly_amount_minor
     AND (
       monthly_rule.monthly_mode IS DISTINCT FROM 'SET_AMOUNT'
       OR indiv.monthly_amount_minor < monthly_rule.monthly_amount_minor
     ) THEN
    source := 'INDIVIDUAL';
  ELSIF 'SINGLE' = ANY(triggers)
     AND indiv.id IS NOT NULL
     AND indiv.single_mode = 'SET_AMOUNT'
     AND single_amount = indiv.single_amount_minor
     AND (
       single_rule.single_mode IS DISTINCT FROM 'SET_AMOUNT'
       OR indiv.single_amount_minor < single_rule.single_amount_minor
     ) THEN
    source := 'INDIVIDUAL';
  END IF;

  RETURN jsonb_build_object(
    'singleAmount', single_amount,
    'monthlyAmount', monthly_amount,
    'prior', prior,
    'principal', remit.source_amount_minor,
    'projected', projected,
    'excess', GREATEST(0, projected - COALESCE(monthly_amount, projected)),
    'triggers', to_jsonb(triggers),
    'outcome', outcome,
    'decision', decision,
    'monthStart', to_char(usage_month, 'YYYY-MM-DD'),
    'regionalRuleId', region_rule.id,
    'regionalVersion', region_rule.version_number,
    'singleRuleId', single_rule.id,
    'singleVersion', single_rule.version_number,
    'monthlyRuleId', monthly_rule.id,
    'monthlyVersion', monthly_rule.version_number,
    'individualLimitId', indiv.id,
    'individualVersion', indiv.version_number,
    'thresholdSource', source,
    'senderCustomerId', remit.sender_customer_id,
    'receiverCustomerId', remit.receiver_customer_id,
    'currencyCode', btrim(remit.currency_code),
    'purposeCode', remit.purpose_code,
    'purposeLabel', remit.purpose_label,
    'jurisdictionBasis', 'SENDER_RESIDENCE'
  );
END;
$fn$;

CREATE FUNCTION "app"."sender_limit_decide"(p_remit uuid, p_confirm boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  measured jsonb;
  revision integer;
  trigger_codes text[];
  decision text;
BEGIN
  measured := app.sender_limit_measure(p_remit, false);
  decision := measured->>'decision';
  IF decision = 'BLOCK_AT_COUNTER' OR (decision = 'REQUIRE_APPROVAL' AND NOT p_confirm) THEN
    RETURN measured;
  END IF;
  UPDATE app.remittances
  SET limit_revision = limit_revision + 1, updated_at = clock_timestamp()
  WHERE id = p_remit
  RETURNING limit_revision INTO revision;
  SELECT COALESCE(array_agg(value ORDER BY ordinality), ARRAY[]::text[])
    INTO trigger_codes
  FROM jsonb_array_elements_text(measured->'triggers') WITH ORDINALITY AS item(value, ordinality);
  INSERT INTO app.sender_limit_evaluations (
    remittance_id, transfer_revision, regional_rule_id, regional_version,
    single_rule_id, single_version, monthly_rule_id, monthly_version,
    individual_limit_id, individual_version, single_effective_minor, monthly_effective_minor,
    prior_counted_minor, principal_minor, projected_total_minor, month_start,
    purpose_code, purpose_label, triggers, outcome, decision,
    sender_customer_id, receiver_customer_id, currency_code
  ) VALUES (
    p_remit, revision,
    (measured->>'regionalRuleId')::uuid, (measured->>'regionalVersion')::integer,
    (measured->>'singleRuleId')::uuid, (measured->>'singleVersion')::integer,
    (measured->>'monthlyRuleId')::uuid, (measured->>'monthlyVersion')::integer,
    (measured->>'individualLimitId')::uuid, (measured->>'individualVersion')::integer,
    (measured->>'singleAmount')::bigint, (measured->>'monthlyAmount')::bigint,
    (measured->>'prior')::bigint, (measured->>'principal')::bigint, (measured->>'projected')::bigint,
    (measured->>'monthStart')::date,
    measured->>'purposeCode', measured->>'purposeLabel', trigger_codes, measured->>'outcome', decision,
    (measured->>'senderCustomerId')::uuid, (measured->>'receiverCustomerId')::uuid, measured->>'currencyCode'
  );
  INSERT INTO app.sender_usage_entries (usage_month_id, remittance_id, principal_minor, status)
  SELECT month_row.id, p_remit, (measured->>'principal')::bigint, 'RESERVED'
  FROM app.sender_usage_months AS month_row
  WHERE month_row.main_agent_id = (SELECT main_agent_id FROM app.remittances WHERE id = p_remit)
    AND month_row.sender_customer_id = (measured->>'senderCustomerId')::uuid
    AND month_row.month_start = (measured->>'monthStart')::date;
  IF measured->>'outcome' = 'PENDING_COMPLIANCE' THEN
    INSERT INTO app.compliance_cases (main_agent_id, remittance_id, triggers)
    SELECT main_agent_id, p_remit, trigger_codes
    FROM app.remittances WHERE id = p_remit;
  END IF;
  RETURN measured;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_submit"(p_actor uuid, p_remit uuid, p_key text, p_confirm boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  creator uuid;
  remit_status text;
  hash text;
  replay jsonb;
  response jsonb;
  measured jsonb;
  decision text;
  release jsonb;
BEGIN
  SELECT main_agent_id, actor_user_id, status::text
    INTO main_id, creator, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR creator IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  hash := md5(concat_ws('|', 'submit', p_actor::text, p_remit::text));
  replay := app.finance_begin(main_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF remit_status <> 'DRAFT'
     OR NOT EXISTS (
       SELECT 1 FROM app.funding_holds
       WHERE remittance_id = p_remit AND status = 'OPEN' AND membership_id IN (
         SELECT id FROM app.memberships WHERE app_user_id = p_actor
       )
     ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  measured := app.sender_limit_decide(p_remit, p_confirm);
  decision := measured->>'decision';
  IF decision = 'BLOCK_AT_COUNTER' THEN
    PERFORM app.finance_release(p_actor, p_remit, p_key || ':release');
    response := jsonb_build_object(
      'id', p_remit,
      'decision', 'BLOCK_AT_COUNTER',
      'status', 'CANCELLED',
      'notice', 'This amount cannot be sent under the applicable rule.',
      'replayed', false
    );
    RETURN app.finance_finish(
      main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
    );
  END IF;
  IF decision = 'REQUIRE_APPROVAL' AND NOT p_confirm THEN
    RETURN jsonb_build_object(
      'id', p_remit,
      'decision', 'REQUIRE_APPROVAL',
      'confirmationRequired', true,
      'notice', 'This amount requires compliance approval. The receiver cannot collect until approved.',
      'replayed', false
    );
  END IF;

  IF measured->>'outcome' = 'PENDING_COMPLIANCE' THEN
    UPDATE app.remittances
    SET status = 'PENDING_COMPLIANCE', updated_at = clock_timestamp()
    WHERE id = p_remit;
    response := jsonb_build_object(
      'id', p_remit,
      'status', 'PENDING_COMPLIANCE',
      'decision', 'REQUIRE_APPROVAL',
      'notice', 'Pending compliance review',
      'replayed', false
    );
    RETURN app.finance_finish(
      main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
    );
  END IF;

  release := app.transfer_release_gate(p_remit);
  IF (release->>'enqueued') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  response := jsonb_build_object(
    'id', p_remit,
    'status', 'PAYOUT_PENDING',
    'decision', 'CONTINUE',
    'idempotencyKey', release->>'idempotencyKey',
    'replayed', false
  );
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_submit"(p_actor uuid, p_remit uuid, p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  RETURN app.transfer_submit(p_actor, p_remit, p_key, true);
END;
$fn$;

CREATE FUNCTION "app"."sender_limit_preview"(p_actor uuid, p_sender uuid, p_principal bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  sender app.customers;
  tenant_currency char(3);
  tenant_zone text;
  as_of date;
  usage_month date;
  prior bigint;
  country_rule app.sending_rule_versions;
  region_rule app.sending_rule_versions;
  monthly_rule app.sending_rule_versions;
  indiv app.customer_sending_limits;
  monthly_amount bigint;
  country_allowance bigint;
  individual_amount bigint;
  single_amount bigint;
  projected bigint;
  decision text;
  notice text;
  show_detail boolean;
BEGIN
  IF p_principal IS NULL OR p_principal <= 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO sender FROM app.customers WHERE id = p_sender;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF NOT (
    EXISTS (
      SELECT 1 FROM app.platform_grants g
      JOIN app.app_users u ON u.id = g.app_user_id
      WHERE g.app_user_id = p_actor AND g.role = 'PLATFORM_ADMIN' AND u.disabled_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM app.memberships
      WHERE app_user_id = p_actor AND main_agent_id = sender.main_agent_id AND deactivated_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;

  SELECT sending_currency_code, compliance_timezone
    INTO tenant_currency, tenant_zone
  FROM app.main_agents WHERE id = sender.main_agent_id;
  show_detail := app.compliance_reviewer(p_actor, sender.main_agent_id)
    OR EXISTS (
      SELECT 1 FROM app.platform_grants
      WHERE app_user_id = p_actor AND role = 'PLATFORM_ADMIN'
    );

  IF sender.residence_country IS NULL OR tenant_currency IS NULL OR tenant_zone IS NULL THEN
    decision := 'BLOCK_AT_COUNTER';
  ELSE
    as_of := (timezone(tenant_zone, clock_timestamp()))::date;
    usage_month := date_trunc('month', as_of)::date;
    SELECT * INTO country_rule
    FROM app.sending_rule_versions
    WHERE main_agent_id = sender.main_agent_id
      AND btrim(scope_country) = btrim(sender.residence_country)
      AND scope_region IS NULL
      AND status = 'PUBLISHED'
      AND effective_on <= as_of
    ORDER BY effective_on DESC
    LIMIT 1;
    IF sender.residence_region IS NOT NULL THEN
      SELECT * INTO region_rule
      FROM app.sending_rule_versions
      WHERE main_agent_id = sender.main_agent_id
        AND btrim(scope_country) = btrim(sender.residence_country)
        AND scope_region = sender.residence_region
        AND status = 'PUBLISHED'
        AND effective_on <= as_of
      ORDER BY effective_on DESC
      LIMIT 1;
    END IF;
    IF region_rule.id IS NOT NULL AND region_rule.monthly_mode = 'SET_AMOUNT' THEN
      monthly_rule := region_rule;
      monthly_amount := region_rule.monthly_amount_minor;
      country_allowance := region_rule.monthly_amount_minor;
    ELSIF region_rule.id IS NOT NULL AND region_rule.monthly_mode = 'NO_THRESHOLD' THEN
      monthly_rule := region_rule;
      monthly_amount := NULL;
      country_allowance := NULL;
    ELSIF country_rule.id IS NULL OR country_rule.monthly_mode NOT IN ('SET_AMOUNT', 'NO_THRESHOLD') THEN
      decision := 'BLOCK_AT_COUNTER';
    ELSE
      monthly_rule := country_rule;
      monthly_amount := CASE WHEN country_rule.monthly_mode = 'SET_AMOUNT' THEN country_rule.monthly_amount_minor ELSE NULL END;
      country_allowance := monthly_amount;
    END IF;

    IF decision IS NULL THEN
      IF region_rule.id IS NOT NULL AND region_rule.single_mode = 'SET_AMOUNT' THEN
        single_amount := region_rule.single_amount_minor;
      ELSIF country_rule.id IS NOT NULL AND country_rule.single_mode = 'SET_AMOUNT' THEN
        single_amount := country_rule.single_amount_minor;
      END IF;
      SELECT * INTO indiv
      FROM app.customer_sending_limits
      WHERE customer_id = sender.id
        AND status = 'PUBLISHED'
        AND effective_on <= as_of
        AND (expires_on IS NULL OR expires_on > as_of)
      ORDER BY effective_on DESC
      LIMIT 1;
      IF indiv.id IS NOT NULL AND indiv.monthly_mode = 'SET_AMOUNT' THEN
        individual_amount := indiv.monthly_amount_minor;
        monthly_amount := CASE
          WHEN monthly_amount IS NULL THEN indiv.monthly_amount_minor
          ELSE LEAST(monthly_amount, indiv.monthly_amount_minor)
        END;
      END IF;
      IF indiv.id IS NOT NULL AND indiv.single_mode = 'SET_AMOUNT' THEN
        single_amount := CASE
          WHEN single_amount IS NULL THEN indiv.single_amount_minor
          ELSE LEAST(single_amount, indiv.single_amount_minor)
        END;
      END IF;
      prior := app.sender_month_prior(sender.main_agent_id, sender.id, usage_month, NULL);
      projected := prior + p_principal;
      decision := app.sender_limit_action(
        monthly_rule.id,
        projected,
        country_allowance,
        individual_amount,
        single_amount IS NOT NULL AND p_principal > single_amount
      );
    END IF;
  END IF;

  notice := CASE decision
    WHEN 'CONTINUE' THEN 'Review transfer'
    WHEN 'REQUIRE_APPROVAL' THEN 'This amount requires compliance approval. The receiver cannot collect until approved.'
    ELSE 'This amount cannot be sent under the applicable rule.'
  END;
  IF NOT show_detail THEN
    RETURN jsonb_build_object(
      'decision', decision,
      'notice', notice,
      'jurisdictionBasis', 'SENDER_RESIDENCE'
    );
  END IF;
  RETURN jsonb_build_object(
    'decision', decision,
    'notice', notice,
    'jurisdictionBasis', 'SENDER_RESIDENCE',
    'allowanceMinor', monthly_amount,
    'priorCountedMinor', prior,
    'projectedTotalMinor', projected,
    'excessMinor', CASE WHEN monthly_amount IS NULL THEN 0 ELSE GREATEST(0, projected - monthly_amount) END,
    'policyVersion', monthly_rule.version_number
  );
END;
$fn$;

DROP FUNCTION "app"."sender_limit_decide"(uuid);

REVOKE ALL ON FUNCTION "app"."sender_month_prior"(uuid, uuid, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sender_limit_action"(uuid, bigint, bigint, bigint, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sender_limit_decide"(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sender_limit_preview"(uuid, uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."transfer_submit"(uuid, uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."sender_month_prior"(uuid, uuid, date, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sender_limit_action"(uuid, bigint, bigint, bigint, boolean) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sender_limit_decide"(uuid, boolean) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sender_limit_preview"(uuid, uuid, bigint) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."transfer_submit"(uuid, uuid, text, boolean) TO app_runtime;
GRANT SELECT, INSERT, DELETE ON "app"."sending_rule_excess_bands" TO app_runtime;
