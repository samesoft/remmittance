-- Sender-limit enforcement at transfer submission.
-- Example amounts in tests are fictional. They are not legal thresholds.
-- A draft does not count. One usage row per transfer counts until it is released once.

ALTER TABLE "app"."remittances"
  ADD COLUMN "limit_revision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "remittances_limit_revision" CHECK ("limit_revision" >= 0);

CREATE TABLE "app"."sender_usage_months" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "sender_customer_id" UUID NOT NULL,
  "month_start" DATE NOT NULL,
  CONSTRAINT "sender_usage_months_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sender_usage_months_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_usage_months_sender_fkey"
    FOREIGN KEY ("sender_customer_id", "main_agent_id")
    REFERENCES "app"."customers" ("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "sender_usage_months_sender_month"
  ON "app"."sender_usage_months" ("main_agent_id", "sender_customer_id", "month_start");

CREATE TABLE "app"."sender_usage_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "usage_month_id" UUID NOT NULL,
  "remittance_id" UUID NOT NULL,
  "principal_minor" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "reserved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "released_at" TIMESTAMPTZ(6),
  CONSTRAINT "sender_usage_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sender_usage_entries_month_fkey"
    FOREIGN KEY ("usage_month_id") REFERENCES "app"."sender_usage_months" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_usage_entries_remittance_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_usage_entries_principal" CHECK ("principal_minor" > 0),
  CONSTRAINT "sender_usage_entries_status" CHECK ("status" IN ('RESERVED', 'RELEASED')),
  CONSTRAINT "sender_usage_entries_release_once" CHECK (
    ("status" = 'RESERVED' AND "released_at" IS NULL)
    OR ("status" = 'RELEASED' AND "released_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "sender_usage_entries_one_transfer"
  ON "app"."sender_usage_entries" ("remittance_id");

CREATE FUNCTION "app"."sender_usage_entry_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'RELEASED'
     OR NEW.usage_month_id IS DISTINCT FROM OLD.usage_month_id
     OR NEW.remittance_id IS DISTINCT FROM OLD.remittance_id
     OR NEW.principal_minor IS DISTINCT FROM OLD.principal_minor
     OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'RESERVED' AND NEW.status = 'RELEASED' AND NEW.released_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "sender_usage_entries_guard"
BEFORE UPDATE OR DELETE ON "app"."sender_usage_entries"
FOR EACH ROW
EXECUTE FUNCTION "app"."sender_usage_entry_guard"();

CREATE TABLE "app"."sender_limit_evaluations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "remittance_id" UUID NOT NULL,
  "transfer_revision" INTEGER NOT NULL,
  "regional_rule_id" UUID NOT NULL,
  "regional_version" INTEGER NOT NULL,
  "single_rule_id" UUID NOT NULL,
  "single_version" INTEGER NOT NULL,
  "monthly_rule_id" UUID NOT NULL,
  "monthly_version" INTEGER NOT NULL,
  "individual_limit_id" UUID,
  "individual_version" INTEGER,
  "single_effective_minor" BIGINT,
  "monthly_effective_minor" BIGINT,
  "prior_counted_minor" BIGINT NOT NULL,
  "principal_minor" BIGINT NOT NULL,
  "projected_total_minor" BIGINT NOT NULL,
  "month_start" DATE NOT NULL,
  "purpose_code" TEXT NOT NULL,
  "purpose_label" TEXT NOT NULL,
  "triggers" TEXT[] NOT NULL,
  "outcome" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "sender_limit_evaluations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sender_limit_evaluations_remittance_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_limit_evaluations_regional_fkey"
    FOREIGN KEY ("regional_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_limit_evaluations_single_fkey"
    FOREIGN KEY ("single_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_limit_evaluations_monthly_fkey"
    FOREIGN KEY ("monthly_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_limit_evaluations_individual_fkey"
    FOREIGN KEY ("individual_limit_id") REFERENCES "app"."customer_sending_limits" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sender_limit_evaluations_amounts" CHECK (
    "transfer_revision" > 0
    AND "prior_counted_minor" >= 0
    AND "principal_minor" > 0
    AND "projected_total_minor" = "prior_counted_minor" + "principal_minor"
    AND ("single_effective_minor" IS NULL OR "single_effective_minor" > 0)
    AND ("monthly_effective_minor" IS NULL OR "monthly_effective_minor" > 0)
  ),
  CONSTRAINT "sender_limit_evaluations_triggers" CHECK ("triggers" <@ ARRAY['SINGLE', 'MONTHLY']::text[]),
  CONSTRAINT "sender_limit_evaluations_outcome" CHECK (
    ("outcome" = 'PASS' AND cardinality("triggers") = 0)
    OR ("outcome" = 'PENDING_COMPLIANCE' AND cardinality("triggers") > 0)
  )
);

CREATE UNIQUE INDEX "sender_limit_evaluations_one_transfer"
  ON "app"."sender_limit_evaluations" ("remittance_id");

CREATE FUNCTION "app"."sender_limit_evaluation_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "sender_limit_evaluations_guard"
BEFORE UPDATE OR DELETE ON "app"."sender_limit_evaluations"
FOR EACH ROW
EXECUTE FUNCTION "app"."sender_limit_evaluation_guard"();

CREATE TABLE "app"."compliance_cases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "remittance_id" UUID NOT NULL,
  "triggers" TEXT[] NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "compliance_cases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "compliance_cases_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "compliance_cases_remittance_fkey"
    FOREIGN KEY ("remittance_id", "main_agent_id")
    REFERENCES "app"."remittances" ("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "compliance_cases_status" CHECK ("status" = 'OPEN'),
  CONSTRAINT "compliance_cases_triggers" CHECK (
    cardinality("triggers") > 0 AND "triggers" <@ ARRAY['SINGLE', 'MONTHLY']::text[]
  )
);

CREATE UNIQUE INDEX "compliance_cases_one_transfer"
  ON "app"."compliance_cases" ("remittance_id");

CREATE FUNCTION "app"."compliance_case_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "compliance_cases_guard"
BEFORE UPDATE OR DELETE ON "app"."compliance_cases"
FOR EACH ROW
EXECUTE FUNCTION "app"."compliance_case_guard"();

CREATE FUNCTION "app"."sender_usage_release"(p_remit uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  month_id uuid;
BEGIN
  SELECT e.usage_month_id INTO month_id
  FROM app.sender_usage_entries e
  WHERE e.remittance_id = p_remit AND e.status = 'RESERVED';
  IF month_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM 1 FROM app.sender_usage_months WHERE id = month_id FOR UPDATE;
  UPDATE app.sender_usage_entries
  SET status = 'RELEASED', released_at = clock_timestamp()
  WHERE remittance_id = p_remit AND status = 'RESERVED';
END;
$fn$;

CREATE FUNCTION "app"."sender_limit_decide"(p_remit uuid)
RETURNS void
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
  single_missing boolean := false;
  monthly_missing boolean := false;
  triggers text[] := ARRAY[]::text[];
  outcome text;
  revision integer;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit;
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
  SELECT COALESCE(SUM(principal_minor), 0) INTO prior
  FROM app.sender_usage_entries
  WHERE usage_month_id = month_id AND status = 'RESERVED';

  IF single_amount IS NOT NULL AND remit.source_amount_minor > single_amount THEN
    triggers := array_append(triggers, 'SINGLE');
  END IF;
  IF monthly_amount IS NOT NULL AND prior + remit.source_amount_minor > monthly_amount THEN
    triggers := array_append(triggers, 'MONTHLY');
  END IF;
  outcome := CASE WHEN cardinality(triggers) = 0 THEN 'PASS' ELSE 'PENDING_COMPLIANCE' END;

  UPDATE app.remittances
  SET limit_revision = limit_revision + 1, updated_at = clock_timestamp()
  WHERE id = remit.id
  RETURNING limit_revision INTO revision;

  IF region_rule.id IS NULL THEN
    region_rule := country_rule;
  END IF;
  INSERT INTO app.sender_limit_evaluations (
    remittance_id, transfer_revision, regional_rule_id, regional_version,
    single_rule_id, single_version, monthly_rule_id, monthly_version,
    individual_limit_id, individual_version, single_effective_minor, monthly_effective_minor,
    prior_counted_minor, principal_minor, projected_total_minor, month_start,
    purpose_code, purpose_label, triggers, outcome
  ) VALUES (
    remit.id, revision, region_rule.id, region_rule.version_number,
    single_rule.id, single_rule.version_number, monthly_rule.id, monthly_rule.version_number,
    indiv.id, indiv.version_number, single_amount, monthly_amount,
    prior, remit.source_amount_minor, prior + remit.source_amount_minor, usage_month,
    remit.purpose_code, remit.purpose_label, triggers, outcome
  );
  INSERT INTO app.sender_usage_entries (usage_month_id, remittance_id, principal_minor, status)
  VALUES (month_id, remit.id, remit.source_amount_minor, 'RESERVED');
  IF outcome = 'PENDING_COMPLIANCE' THEN
    INSERT INTO app.compliance_cases (main_agent_id, remittance_id, triggers)
    VALUES (remit.main_agent_id, remit.id, triggers);
  END IF;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_submit"(p_actor uuid, p_remit uuid, p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  creator uuid;
  remit_status text;
  amount bigint;
  currency char(3);
  reference text;
  provider_key text;
  hash text;
  replay jsonb;
  response jsonb;
  decision text;
BEGIN
  SELECT main_agent_id, actor_user_id, status::text, total_debit_minor, currency_code, transfer_reference
    INTO main_id, creator, remit_status, amount, currency, reference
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

  PERFORM app.sender_limit_decide(p_remit);
  SELECT outcome INTO decision FROM app.sender_limit_evaluations WHERE remittance_id = p_remit;
  IF decision = 'PENDING_COMPLIANCE' THEN
    UPDATE app.remittances
    SET status = 'PENDING_COMPLIANCE', updated_at = clock_timestamp()
    WHERE id = p_remit;
    response := jsonb_build_object(
      'id', p_remit,
      'status', 'PENDING_COMPLIANCE',
      'notice', 'Pending compliance review',
      'replayed', false
    );
    RETURN app.finance_finish(
      main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
    );
  END IF;

  provider_key := 'payout-' || replace(p_remit::text, '-', '');
  INSERT INTO app.outbox_events (
    main_agent_id, remittance_id, event_type, payload, status
  ) VALUES (
    main_id, p_remit, 'payout.submit',
    jsonb_build_object(
      'idempotencyKey', provider_key,
      'amountMinor', amount::text,
      'currency', btrim(currency),
      'transferReference', reference
    ),
    'PENDING'
  );
  UPDATE app.remittances
  SET status = 'PAYOUT_PENDING',
      provider_resolution = 'SUBMITTED',
      provider_idempotency_key = provider_key,
      updated_at = clock_timestamp()
  WHERE id = p_remit;
  response := jsonb_build_object(
    'id', p_remit,
    'status', 'PAYOUT_PENDING',
    'idempotencyKey', provider_key,
    'replayed', false
  );
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_cancel"(p_actor uuid, p_remit uuid, p_key text)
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
BEGIN
  SELECT main_agent_id, actor_user_id, status::text
    INTO main_id, creator, remit_status
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND OR creator IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF remit_status NOT IN ('DRAFT', 'PENDING_COMPLIANCE')
     OR EXISTS (
       SELECT 1 FROM app.outbox_events
       WHERE remittance_id = p_remit AND event_type = 'payout.submit'
     ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM app.funding_holds WHERE remittance_id = p_remit) THEN
    response := app.finance_release(p_actor, p_remit, p_key);
    PERFORM app.sender_usage_release(p_remit);
    RETURN response;
  END IF;
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  hash := md5(concat_ws('|', 'cancel-draft', p_actor::text, p_remit::text));
  replay := app.finance_begin(main_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  UPDATE app.remittances
  SET status = 'CANCELLED', updated_at = clock_timestamp()
  WHERE id = p_remit;
  PERFORM app.sender_usage_release(p_remit);
  response := jsonb_build_object('id', p_remit, 'status', 'CANCELLED', 'replayed', false);
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_cancel', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_mark_failed"(p_remit uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  owner uuid;
  hold_state text;
  remit_status text;
BEGIN
  SELECT m.app_user_id, h.status::text, r.status::text
    INTO owner, hold_state, remit_status
  FROM app.funding_holds h
  JOIN app.memberships m ON m.id = h.membership_id
  JOIN app.remittances r ON r.id = h.remittance_id
  WHERE h.remittance_id = p_remit;
  IF hold_state = 'OPEN' AND remit_status = 'PAYOUT_PENDING' THEN
    PERFORM app.finance_release(owner, p_remit, 'provider-fail-' || p_remit::text);
    UPDATE app.remittances
    SET status = 'FAILED', provider_resolution = 'FAILED', updated_at = clock_timestamp()
    WHERE id = p_remit;
    PERFORM app.sender_usage_release(p_remit);
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."sender_limit_read"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  response jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_ADMIN'
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT jsonb_build_object(
    'remittanceId', remittance_id,
    'transferRevision', transfer_revision,
    'regionalRuleId', regional_rule_id,
    'regionalVersion', regional_version,
    'singleRuleId', single_rule_id,
    'singleVersion', single_version,
    'monthlyRuleId', monthly_rule_id,
    'monthlyVersion', monthly_version,
    'individualLimitId', individual_limit_id,
    'individualVersion', individual_version,
    'singleEffectiveMinor', single_effective_minor,
    'monthlyEffectiveMinor', monthly_effective_minor,
    'priorCountedMinor', prior_counted_minor,
    'principalMinor', principal_minor,
    'projectedTotalMinor', projected_total_minor,
    'monthStart', to_char(month_start, 'YYYY-MM-DD'),
    'purposeCode', purpose_code,
    'purposeLabel', purpose_label,
    'triggers', triggers,
    'outcome', outcome
  ) INTO response
  FROM app.sender_limit_evaluations
  WHERE remittance_id = p_remit;
  IF response IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN response;
END;
$fn$;

REVOKE ALL ON FUNCTION app.sender_usage_release(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.sender_limit_decide(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.sender_limit_read(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sender_usage_release(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.sender_limit_decide(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.sender_limit_read(uuid, uuid) TO app_runtime;

REVOKE ALL ON TABLE app.sender_usage_months FROM app_runtime;
REVOKE ALL ON TABLE app.sender_usage_entries FROM app_runtime;
REVOKE ALL ON TABLE app.sender_limit_evaluations FROM app_runtime;
REVOKE ALL ON TABLE app.compliance_cases FROM app_runtime;
