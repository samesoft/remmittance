-- Compliance review is an explicit grant. Approval is one exception for this
-- transfer revision. It does not change a regional rule or an individual limit,
-- and it does not release the sender's counted usage.

ALTER TABLE "app"."sender_limit_evaluations"
  ADD COLUMN "sender_customer_id" UUID,
  ADD COLUMN "receiver_customer_id" UUID,
  ADD COLUMN "currency_code" CHAR(3);

ALTER TABLE "app"."sender_limit_evaluations" DISABLE TRIGGER "sender_limit_evaluations_guard";

UPDATE "app"."sender_limit_evaluations" AS evaluation
SET "sender_customer_id" = remittance."sender_customer_id",
    "receiver_customer_id" = remittance."receiver_customer_id",
    "currency_code" = remittance."currency_code"
FROM "app"."remittances" AS remittance
WHERE remittance."id" = evaluation."remittance_id"
  AND evaluation."sender_customer_id" IS NULL;

ALTER TABLE "app"."sender_limit_evaluations" ENABLE TRIGGER "sender_limit_evaluations_guard";

ALTER TABLE "app"."sender_limit_evaluations"
  ALTER COLUMN "sender_customer_id" SET NOT NULL,
  ALTER COLUMN "receiver_customer_id" SET NOT NULL,
  ALTER COLUMN "currency_code" SET NOT NULL;

ALTER TABLE "app"."sender_limit_evaluations"
  ADD CONSTRAINT "sender_limit_evaluations_sender_fkey"
    FOREIGN KEY ("sender_customer_id") REFERENCES "app"."customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sender_limit_evaluations_receiver_fkey"
    FOREIGN KEY ("receiver_customer_id") REFERENCES "app"."customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."compliance_cases" DROP CONSTRAINT "compliance_cases_status";

ALTER TABLE "app"."compliance_cases"
  ADD CONSTRAINT "compliance_cases_status"
  CHECK ("status" IN ('OPEN', 'INFORMATION_REQUESTED', 'APPROVED', 'REJECTED'));

CREATE OR REPLACE FUNCTION "app"."compliance_case_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."main_agent_id" IS DISTINCT FROM OLD."main_agent_id"
     OR NEW."remittance_id" IS DISTINCT FROM OLD."remittance_id"
     OR NEW."triggers" IS DISTINCT FROM OLD."triggers"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" IS NOT DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD."status" = 'OPEN' AND NEW."status" IN ('INFORMATION_REQUESTED', 'APPROVED', 'REJECTED') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'INFORMATION_REQUESTED' AND NEW."status" IN ('APPROVED', 'REJECTED') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TABLE "app"."compliance_review_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "app_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "compliance_review_grants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "compliance_review_grants_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "compliance_review_grants_user_fkey"
    FOREIGN KEY ("app_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "compliance_review_grants_one_reviewer"
  ON "app"."compliance_review_grants" ("main_agent_id", "app_user_id");

CREATE INDEX "compliance_review_grants_user"
  ON "app"."compliance_review_grants" ("app_user_id");

CREATE TABLE "app"."compliance_case_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "case_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "transfer_revision" INTEGER NOT NULL,
  "prior_counted_minor" BIGINT NOT NULL,
  "projected_total_minor" BIGINT NOT NULL,
  "triggers" TEXT[] NOT NULL,
  "threshold_source" TEXT NOT NULL,
  "month_start" DATE NOT NULL,
  "rechecked" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "compliance_case_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "compliance_case_events_case_fkey"
    FOREIGN KEY ("case_id") REFERENCES "app"."compliance_cases" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "compliance_case_events_actor_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "compliance_case_events_action"
    CHECK ("action" IN ('APPROVE', 'REJECT', 'REQUEST_INFORMATION')),
  CONSTRAINT "compliance_case_events_reason"
    CHECK (char_length("reason") BETWEEN 1 AND 500),
  CONSTRAINT "compliance_case_events_source"
    CHECK ("threshold_source" IN ('REGIONAL', 'INDIVIDUAL')),
  CONSTRAINT "compliance_case_events_amounts"
    CHECK (
      "transfer_revision" > 0
      AND "prior_counted_minor" >= 0
      AND "projected_total_minor" >= "prior_counted_minor"
      AND "triggers" <@ ARRAY['SINGLE', 'MONTHLY']::text[]
    )
);

CREATE FUNCTION "app"."compliance_case_event_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "compliance_case_events_guard"
BEFORE UPDATE OR DELETE ON "app"."compliance_case_events"
FOR EACH ROW
EXECUTE FUNCTION "app"."compliance_case_event_guard"();

CREATE FUNCTION "app"."compliance_trigger_labels"(p_triggers text[])
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(jsonb_agg(label ORDER BY ordinality), '[]'::jsonb)
  FROM (
    SELECT
      CASE item.trigger_code
        WHEN 'MONTHLY' THEN 'MONTHLY_THRESHOLD_EXCEEDED'
        WHEN 'SINGLE' THEN 'SINGLE_TRANSFER_THRESHOLD_EXCEEDED'
        ELSE item.trigger_code
      END AS label,
      item.ordinality
    FROM unnest(p_triggers) WITH ORDINALITY AS item(trigger_code, ordinality)
  ) labeled
$$;

CREATE FUNCTION "app"."sender_limit_measure"(p_remit uuid, p_exclude boolean)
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
  single_missing boolean := false;
  monthly_missing boolean := false;
  triggers text[] := ARRAY[]::text[];
  outcome text;
  source text := 'REGIONAL';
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
  WHERE usage_month_id = month_id
    AND status = 'RESERVED'
    AND (NOT p_exclude OR remittance_id <> p_remit);

  IF single_amount IS NOT NULL AND remit.source_amount_minor > single_amount THEN
    triggers := array_append(triggers, 'SINGLE');
  END IF;
  IF monthly_amount IS NOT NULL AND prior + remit.source_amount_minor > monthly_amount THEN
    triggers := array_append(triggers, 'MONTHLY');
  END IF;
  outcome := CASE WHEN cardinality(triggers) = 0 THEN 'PASS' ELSE 'PENDING_COMPLIANCE' END;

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
    'projected', prior + remit.source_amount_minor,
    'triggers', to_jsonb(triggers),
    'outcome', outcome,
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
    'purposeLabel', remit.purpose_label
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."sender_limit_decide"(p_remit uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  measured jsonb;
  revision integer;
  trigger_codes text[];
BEGIN
  measured := app.sender_limit_measure(p_remit, false);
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
    purpose_code, purpose_label, triggers, outcome,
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
    measured->>'purposeCode', measured->>'purposeLabel', trigger_codes, measured->>'outcome',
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
END;
$fn$;

CREATE FUNCTION "app"."compliance_terms_match"(p_remit uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.remittances AS remittance
    JOIN app.sender_limit_evaluations AS evaluation ON evaluation.remittance_id = remittance.id
    WHERE remittance.id = p_remit
      AND remittance.sender_customer_id = evaluation.sender_customer_id
      AND remittance.receiver_customer_id = evaluation.receiver_customer_id
      AND remittance.source_amount_minor = evaluation.principal_minor
      AND btrim(remittance.currency_code) = btrim(evaluation.currency_code)
      AND remittance.purpose_code IS NOT DISTINCT FROM evaluation.purpose_code
  )
$$;

CREATE FUNCTION "app"."transfer_release_state"(p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit app.remittances;
  evaluation app.sender_limit_evaluations;
  case_status text;
  hold_open boolean;
  existing jsonb;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'enqueued', false);
  END IF;
  SELECT payload INTO existing
  FROM app.outbox_events
  WHERE remittance_id = p_remit AND event_type = 'payout.submit'
  LIMIT 1;
  SELECT * INTO evaluation FROM app.sender_limit_evaluations WHERE remittance_id = p_remit;
  SELECT status INTO case_status FROM app.compliance_cases WHERE remittance_id = p_remit;

  IF existing IS NOT NULL THEN
    IF case_status IS NOT NULL AND NOT app.compliance_terms_match(p_remit) THEN
      RETURN jsonb_build_object('allowed', false, 'enqueued', false, 'notice', 'Approval no longer matches this transfer');
    END IF;
    RETURN jsonb_build_object('allowed', true, 'enqueued', false, 'idempotencyKey', existing->>'idempotencyKey');
  END IF;

  IF evaluation.id IS NULL OR NOT app.compliance_terms_match(p_remit) THEN
    RETURN jsonb_build_object('allowed', false, 'enqueued', false);
  END IF;
  IF NOT (
    (evaluation.outcome = 'PASS' AND case_status IS NULL)
    OR case_status = 'APPROVED'
  ) THEN
    RETURN jsonb_build_object('allowed', false, 'enqueued', false);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM app.funding_holds AS hold
    JOIN app.memberships AS membership ON membership.id = hold.membership_id
    JOIN app.sub_agents AS branch ON branch.id = membership.sub_agent_id
    JOIN app.main_agents AS tenant ON tenant.id = branch.main_agent_id
    JOIN app.app_users AS actor ON actor.id = membership.app_user_id
    WHERE hold.remittance_id = p_remit
      AND hold.status = 'OPEN'
      AND membership.deactivated_at IS NULL
      AND branch.deactivated_at IS NULL
      AND tenant.deactivated_at IS NULL
      AND actor.disabled_at IS NULL
  ) INTO hold_open;
  IF NOT hold_open THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'enqueued', false,
      'notice', 'Compliance approved — awaiting funding'
    );
  END IF;
  RETURN jsonb_build_object('allowed', true, 'enqueued', false);
END;
$fn$;

CREATE FUNCTION "app"."transfer_release_gate"(p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit app.remittances;
  state jsonb;
  provider_key text;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.outbox_events
    WHERE remittance_id = p_remit AND event_type = 'payout.submit'
  ) THEN
    RETURN app.transfer_release_state(p_remit);
  END IF;
  state := app.transfer_release_state(p_remit);
  IF (state->>'allowed') IS DISTINCT FROM 'true' THEN
    RETURN state;
  END IF;
  provider_key := 'payout-' || replace(p_remit::text, '-', '');
  BEGIN
    INSERT INTO app.outbox_events (main_agent_id, remittance_id, event_type, payload, status)
    VALUES (
      remit.main_agent_id, p_remit, 'payout.submit',
      jsonb_build_object(
        'idempotencyKey', provider_key,
        'amountMinor', remit.total_debit_minor::text,
        'currency', btrim(remit.currency_code),
        'transferReference', remit.transfer_reference
      ),
      'PENDING'
    );
  EXCEPTION
    WHEN unique_violation THEN
      RETURN app.transfer_release_state(p_remit);
  END;
  UPDATE app.remittances
  SET status = 'PAYOUT_PENDING',
      provider_resolution = 'SUBMITTED',
      provider_idempotency_key = provider_key,
      updated_at = clock_timestamp()
  WHERE id = p_remit;
  RETURN jsonb_build_object('allowed', true, 'enqueued', true, 'idempotencyKey', provider_key);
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
  hash text;
  replay jsonb;
  response jsonb;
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

  release := app.transfer_release_gate(p_remit);
  IF (release->>'enqueued') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  response := jsonb_build_object(
    'id', p_remit,
    'status', 'PAYOUT_PENDING',
    'idempotencyKey', release->>'idempotencyKey',
    'replayed', false
  );
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_submit', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_claim_submission"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  payload jsonb;
  creator uuid;
BEGIN
  SELECT actor_user_id INTO creator FROM app.remittances WHERE id = p_remit;
  IF creator IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RETURN jsonb_build_object('claimed', false);
  END IF;
  UPDATE app.outbox_events
  SET status = 'PUBLISHED', published_at = clock_timestamp()
  WHERE remittance_id = p_remit
    AND event_type = 'payout.submit'
    AND status = 'PENDING'
  RETURNING outbox_events.payload INTO payload;
  IF payload IS NULL THEN
    RETURN jsonb_build_object('claimed', false);
  END IF;
  RETURN payload || jsonb_build_object('claimed', true);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  remit_status text;
  mem_id uuid;
  branch_id uuid;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  SELECT sub_agent_id INTO branch_id FROM app.memberships WHERE id = mem_id;
  INSERT INTO app.remittance_agent_participations (
    main_agent_id, remittance_id, membership_id, sub_agent_id, side, served_at
  ) VALUES (
    main_id, p_remit, mem_id, branch_id, 'PAYOUT', clock_timestamp()
  )
  ON CONFLICT (remittance_id, side) DO NOTHING;
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAYOUT_PENDING', 'side', 'PAYOUT');
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_preview_payout"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  receiver_id uuid;
  remit_status text;
  response jsonb;
BEGIN
  SELECT receiver_customer_id, status::text
    INTO receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM app.transfer_serving_membership(p_actor, receiver_id);
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;

CREATE FUNCTION "app"."compliance_threshold_source"(p_evaluation_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  evaluation app.sender_limit_evaluations;
  monthly_rule app.sending_rule_versions;
  single_rule app.sending_rule_versions;
  indiv app.customer_sending_limits;
BEGIN
  SELECT * INTO evaluation FROM app.sender_limit_evaluations WHERE id = p_evaluation_id;
  SELECT * INTO monthly_rule FROM app.sending_rule_versions WHERE id = evaluation.monthly_rule_id;
  SELECT * INTO single_rule FROM app.sending_rule_versions WHERE id = evaluation.single_rule_id;
  IF evaluation.individual_limit_id IS NOT NULL THEN
    SELECT * INTO indiv FROM app.customer_sending_limits WHERE id = evaluation.individual_limit_id;
  END IF;
  IF 'MONTHLY' = ANY(evaluation.triggers)
     AND indiv.id IS NOT NULL
     AND indiv.monthly_mode = 'SET_AMOUNT'
     AND evaluation.monthly_effective_minor = indiv.monthly_amount_minor
     AND (
       monthly_rule.monthly_mode IS DISTINCT FROM 'SET_AMOUNT'
       OR indiv.monthly_amount_minor < monthly_rule.monthly_amount_minor
     ) THEN
    RETURN 'INDIVIDUAL';
  END IF;
  IF 'SINGLE' = ANY(evaluation.triggers)
     AND indiv.id IS NOT NULL
     AND indiv.single_mode = 'SET_AMOUNT'
     AND evaluation.single_effective_minor = indiv.single_amount_minor
     AND (
       single_rule.single_mode IS DISTINCT FROM 'SET_AMOUNT'
       OR indiv.single_amount_minor < single_rule.single_amount_minor
     ) THEN
    RETURN 'INDIVIDUAL';
  END IF;
  RETURN 'REGIONAL';
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_payload"(p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  remit app.remittances;
  evaluation app.sender_limit_evaluations;
  sender app.customers;
  monthly_rule app.sending_rule_versions;
  indiv app.customer_sending_limits;
  history jsonb;
  state jsonb;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case;
  SELECT * INTO remit FROM app.remittances WHERE id = case_row.remittance_id;
  SELECT * INTO evaluation FROM app.sender_limit_evaluations WHERE remittance_id = remit.id;
  SELECT * INTO sender FROM app.customers WHERE id = remit.sender_customer_id;
  SELECT * INTO monthly_rule FROM app.sending_rule_versions WHERE id = evaluation.monthly_rule_id;
  IF evaluation.individual_limit_id IS NOT NULL THEN
    SELECT * INTO indiv FROM app.customer_sending_limits WHERE id = evaluation.individual_limit_id;
  END IF;
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'action', event.action,
      'reason', event.reason,
      'at', event.created_at,
      'rechecked', event.rechecked
    ) ORDER BY event.created_at
  ), '[]'::jsonb) INTO history
  FROM app.compliance_case_events AS event
  WHERE event.case_id = p_case;
  state := app.transfer_release_state(remit.id);
  RETURN jsonb_build_object(
    'id', case_row.id,
    'remittanceId', remit.id,
    'transferReference', remit.transfer_reference,
    'senderName', remit.sender_given_name || ' ' || remit.sender_family_name,
    'amountMinor', remit.source_amount_minor,
    'currencyCode', btrim(remit.currency_code),
    'submittedAt', case_row.created_at,
    'regionCode', sender.residence_region,
    'purposeCode', remit.purpose_code,
    'triggers', app.compliance_trigger_labels(evaluation.triggers),
    'thresholdSource', app.compliance_threshold_source(evaluation.id),
    'priorCountedMinor', evaluation.prior_counted_minor,
    'projectedTotalMinor', evaluation.projected_total_minor,
    'monthlyThresholdMinor', evaluation.monthly_effective_minor,
    'regionalMonthlyMinor', CASE WHEN monthly_rule.monthly_mode = 'SET_AMOUNT' THEN monthly_rule.monthly_amount_minor ELSE NULL END,
    'individualMonthlyMinor', CASE WHEN indiv.monthly_mode = 'SET_AMOUNT' THEN indiv.monthly_amount_minor ELSE NULL END,
    'transferRevision', evaluation.transfer_revision,
    'caseStatus', case_row.status,
    'remittanceStatus', remit.status,
    'notice', state->>'notice',
    'decisionChanged', false,
    'history', history
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_reviewer"(p_actor uuid, p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.compliance_review_grants AS grant_row
    JOIN app.app_users AS reviewer ON reviewer.id = grant_row.app_user_id
    WHERE grant_row.app_user_id = p_actor
      AND (p_tenant IS NULL OR grant_row.main_agent_id = p_tenant)
      AND reviewer.disabled_at IS NULL
  )
$$;

CREATE FUNCTION "app"."compliance_queue"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  response jsonb;
BEGIN
  IF NOT app.compliance_reviewer(p_actor, NULL) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT COALESCE(jsonb_agg(app.compliance_case_payload(case_row.id) ORDER BY case_row.created_at), '[]'::jsonb)
    INTO response
  FROM app.compliance_cases AS case_row
  JOIN app.remittances AS remittance ON remittance.id = case_row.remittance_id
  WHERE app.compliance_reviewer(p_actor, case_row.main_agent_id)
    AND (
      case_row.status IN ('OPEN', 'INFORMATION_REQUESTED')
      OR (case_row.status = 'APPROVED' AND remittance.status = 'PENDING_COMPLIANCE')
    );
  RETURN response;
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_read"(p_actor uuid, p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
BEGIN
  SELECT main_agent_id INTO tenant FROM app.compliance_cases WHERE id = p_case;
  IF tenant IS NULL OR NOT app.compliance_reviewer(p_actor, tenant) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN app.compliance_case_payload(p_case);
END;
$fn$;

CREATE FUNCTION "app"."compliance_decide"(
  p_actor uuid,
  p_case uuid,
  p_action text,
  p_reason text,
  p_revision integer,
  p_confirm boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  remit app.remittances;
  evaluation app.sender_limit_evaluations;
  measured jsonb;
  trigger_codes text[];
  changed boolean := false;
  release jsonb;
  owner uuid;
  reason text;
  body jsonb;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR NOT app.compliance_reviewer(p_actor, case_row.main_agent_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  reason := btrim(p_reason);
  IF p_action NOT IN ('APPROVE', 'REJECT', 'REQUEST_INFORMATION')
     OR reason IS NULL
     OR char_length(reason) < 1
     OR char_length(reason) > 500 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO remit FROM app.remittances WHERE id = case_row.remittance_id FOR UPDATE;
  SELECT * INTO evaluation FROM app.sender_limit_evaluations WHERE remittance_id = remit.id;
  IF evaluation.id IS NULL OR evaluation.transfer_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'conflict invalidated' USING ERRCODE = '23514';
  END IF;
  IF p_action = 'APPROVE' AND remit.actor_user_id = p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'APPROVE' AND case_row.status = 'APPROVED' THEN
    release := app.transfer_release_gate(remit.id);
    body := app.compliance_case_payload(p_case);
    RETURN jsonb_build_object(
      'result', 'approved',
      'applied', true,
      'enqueued', COALESCE((release->>'enqueued')::boolean, false),
      'notice', release->>'notice',
      'decisionChanged', false,
      'case', body || jsonb_build_object('notice', release->>'notice')
    );
  END IF;

  IF case_row.status NOT IN ('OPEN', 'INFORMATION_REQUESTED') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF NOT app.compliance_terms_match(remit.id) THEN
    RAISE EXCEPTION 'conflict invalidated' USING ERRCODE = '23514';
  END IF;

  IF p_action = 'REQUEST_INFORMATION' THEN
    IF case_row.status = 'OPEN' THEN
      UPDATE app.compliance_cases SET status = 'INFORMATION_REQUESTED' WHERE id = p_case;
    END IF;
    INSERT INTO app.compliance_case_events (
      case_id, actor_user_id, action, reason, transfer_revision,
      prior_counted_minor, projected_total_minor, triggers, threshold_source, month_start, rechecked
    ) VALUES (
      p_case, p_actor, 'REQUEST_INFORMATION', reason, evaluation.transfer_revision,
      evaluation.prior_counted_minor, evaluation.projected_total_minor, evaluation.triggers,
      app.compliance_threshold_source(evaluation.id), evaluation.month_start, false
    );
    body := app.compliance_case_payload(p_case);
    RETURN jsonb_build_object(
      'result', 'information_requested',
      'applied', true,
      'enqueued', false,
      'decisionChanged', false,
      'case', body
    );
  END IF;

  IF p_action = 'REJECT' THEN
    SELECT membership.app_user_id INTO owner
    FROM app.funding_holds AS hold
    JOIN app.memberships AS membership ON membership.id = hold.membership_id
    WHERE hold.remittance_id = remit.id AND hold.status = 'OPEN';
    IF owner IS NULL THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    PERFORM app.finance_release(owner, remit.id, 'compliance-reject-' || p_case::text);
    PERFORM app.sender_usage_release(remit.id);
    UPDATE app.compliance_cases SET status = 'REJECTED' WHERE id = p_case;
    INSERT INTO app.compliance_case_events (
      case_id, actor_user_id, action, reason, transfer_revision,
      prior_counted_minor, projected_total_minor, triggers, threshold_source, month_start, rechecked
    ) VALUES (
      p_case, p_actor, 'REJECT', reason, evaluation.transfer_revision,
      evaluation.prior_counted_minor, evaluation.projected_total_minor, evaluation.triggers,
      app.compliance_threshold_source(evaluation.id), evaluation.month_start, false
    );
    body := app.compliance_case_payload(p_case);
    RETURN jsonb_build_object(
      'result', 'rejected',
      'applied', true,
      'enqueued', false,
      'decisionChanged', false,
      'case', body
    );
  END IF;

  measured := app.sender_limit_measure(remit.id, true);
  SELECT COALESCE(array_agg(value ORDER BY ordinality), ARRAY[]::text[])
    INTO trigger_codes
  FROM jsonb_array_elements_text(measured->'triggers') WITH ORDINALITY AS item(value, ordinality);
  changed := evaluation.month_start IS DISTINCT FROM (measured->>'monthStart')::date
    OR to_jsonb(evaluation.triggers) IS DISTINCT FROM measured->'triggers'
    OR evaluation.single_effective_minor IS DISTINCT FROM (measured->>'singleAmount')::bigint
    OR evaluation.monthly_effective_minor IS DISTINCT FROM (measured->>'monthlyAmount')::bigint
    OR evaluation.outcome IS DISTINCT FROM measured->>'outcome'
    OR evaluation.regional_rule_id IS DISTINCT FROM (measured->>'regionalRuleId')::uuid
    OR evaluation.regional_version IS DISTINCT FROM (measured->>'regionalVersion')::integer
    OR evaluation.individual_limit_id IS DISTINCT FROM (measured->>'individualLimitId')::uuid
    OR evaluation.individual_version IS DISTINCT FROM (measured->>'individualVersion')::integer;
  body := app.compliance_case_payload(p_case);
  IF changed AND p_confirm IS DISTINCT FROM true THEN
    RETURN jsonb_build_object(
      'result', 'changed',
      'applied', false,
      'enqueued', false,
      'decisionChanged', true,
      'notice', 'The applicable rule changed. Confirm to approve this transfer under the current evaluation.',
      'case', body || jsonb_build_object(
        'decisionChanged', true,
        'priorCountedMinor', (measured->>'prior')::bigint,
        'projectedTotalMinor', (measured->>'projected')::bigint,
        'triggers', app.compliance_trigger_labels(trigger_codes),
        'thresholdSource', measured->>'thresholdSource',
        'monthlyThresholdMinor', (measured->>'monthlyAmount')::bigint,
        'notice', 'The applicable rule changed. Confirm to approve this transfer under the current evaluation.'
      )
    );
  END IF;

  UPDATE app.compliance_cases SET status = 'APPROVED' WHERE id = p_case;
  INSERT INTO app.compliance_case_events (
    case_id, actor_user_id, action, reason, transfer_revision,
    prior_counted_minor, projected_total_minor, triggers, threshold_source, month_start, rechecked
  ) VALUES (
    p_case, p_actor, 'APPROVE', reason, evaluation.transfer_revision,
    (measured->>'prior')::bigint, (measured->>'projected')::bigint, trigger_codes,
    measured->>'thresholdSource', (measured->>'monthStart')::date, changed
  );
  release := app.transfer_release_gate(remit.id);
  body := app.compliance_case_payload(p_case);
  RETURN jsonb_build_object(
    'result', 'approved',
    'applied', true,
    'enqueued', COALESCE((release->>'enqueued')::boolean, false),
    'notice', release->>'notice',
    'decisionChanged', false,
    'case', body || jsonb_build_object(
      'notice', release->>'notice',
      'priorCountedMinor', (measured->>'prior')::bigint,
      'projectedTotalMinor', (measured->>'projected')::bigint,
      'thresholdSource', measured->>'thresholdSource'
    )
  );
END;
$fn$;

REVOKE ALL ON FUNCTION app.sender_limit_measure(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_terms_match(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_release_state(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_release_gate(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_trigger_labels(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_threshold_source(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_payload(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_reviewer(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_queue(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_read(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_decide(uuid, uuid, text, text, integer, boolean) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.compliance_queue(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_read(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_decide(uuid, uuid, text, text, integer, boolean) TO app_runtime;

REVOKE ALL ON TABLE app.compliance_review_grants FROM app_runtime;
REVOKE ALL ON TABLE app.compliance_case_events FROM app_runtime;
