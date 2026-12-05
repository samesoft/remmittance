-- Case report reads compliance_cases and compliance_case_events.
-- It does not add a report table. Snapshot columns are written when the case
-- is queued and are not revised when a profile, branch, or rule changes later.
-- first_review_at is set only by a review-started event. It is not copied from
-- updated_at. A resolved case cannot be reopened, so the original decision time stays.

ALTER TABLE "app"."compliance_cases"
  ADD COLUMN "submitted_at" TIMESTAMPTZ(6),
  ADD COLUMN "queued_at" TIMESTAMPTZ(6),
  ADD COLUMN "first_review_at" TIMESTAMPTZ(6),
  ADD COLUMN "resolved_at" TIMESTAMPTZ(6),
  ADD COLUMN "submitted_by_membership_id" UUID,
  ADD COLUMN "submitted_by_name" TEXT,
  ADD COLUMN "assigned_to_membership_id" UUID,
  ADD COLUMN "assigned_to_name" TEXT,
  ADD COLUMN "resolved_by_membership_id" UUID,
  ADD COLUMN "resolved_by_name" TEXT,
  ADD COLUMN "decision_action" TEXT,
  ADD COLUMN "decision_reason" TEXT,
  ADD COLUMN "transfer_reference" TEXT,
  ADD COLUMN "transfer_revision" INTEGER,
  ADD COLUMN "principal_minor" BIGINT,
  ADD COLUMN "currency_code" CHAR(3),
  ADD COLUMN "purpose_code" TEXT,
  ADD COLUMN "purpose_label" TEXT,
  ADD COLUMN "sender_name" TEXT,
  ADD COLUMN "receiver_name" TEXT,
  ADD COLUMN "origin_country" CHAR(2),
  ADD COLUMN "origin_region" TEXT,
  ADD COLUMN "destination_country" CHAR(2),
  ADD COLUMN "destination_region" TEXT,
  ADD COLUMN "corridor_code" TEXT,
  ADD COLUMN "sending_branch_id" UUID,
  ADD COLUMN "sending_branch_name" TEXT,
  ADD COLUMN "sending_branch_country" CHAR(2),
  ADD COLUMN "sending_locality" TEXT,
  ADD COLUMN "sending_timezone" TEXT,
  ADD COLUMN "compliance_timezone" TEXT,
  ADD COLUMN "regional_rule_id" UUID,
  ADD COLUMN "regional_version" INTEGER,
  ADD COLUMN "single_rule_id" UUID,
  ADD COLUMN "single_version" INTEGER,
  ADD COLUMN "monthly_rule_id" UUID,
  ADD COLUMN "monthly_version" INTEGER,
  ADD COLUMN "individual_limit_id" UUID,
  ADD COLUMN "individual_version" INTEGER,
  ADD COLUMN "threshold_source" TEXT;

ALTER TABLE "app"."compliance_cases"
  ADD CONSTRAINT "compliance_cases_submitted_by_fkey"
    FOREIGN KEY ("submitted_by_membership_id") REFERENCES "app"."memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_assigned_to_fkey"
    FOREIGN KEY ("assigned_to_membership_id") REFERENCES "app"."memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_resolved_by_fkey"
    FOREIGN KEY ("resolved_by_membership_id") REFERENCES "app"."memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_sending_branch_fkey"
    FOREIGN KEY ("sending_branch_id") REFERENCES "app"."sub_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_currency_fkey"
    FOREIGN KEY ("currency_code") REFERENCES "app"."currencies" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_regional_rule_fkey"
    FOREIGN KEY ("regional_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_single_rule_fkey"
    FOREIGN KEY ("single_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_monthly_rule_fkey"
    FOREIGN KEY ("monthly_rule_id") REFERENCES "app"."sending_rule_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_individual_limit_fkey"
    FOREIGN KEY ("individual_limit_id") REFERENCES "app"."customer_sending_limits" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_cases_snapshot_amounts" CHECK (
    ("principal_minor" IS NULL OR "principal_minor" > 0)
    AND ("transfer_revision" IS NULL OR "transfer_revision" > 0)
  ),
  ADD CONSTRAINT "compliance_cases_threshold_source" CHECK (
    "threshold_source" IS NULL OR "threshold_source" IN ('REGIONAL', 'INDIVIDUAL')
  ),
  ADD CONSTRAINT "compliance_cases_resolution" CHECK (
    (
      "resolved_at" IS NULL
      AND "decision_action" IS NULL
      AND "decision_reason" IS NULL
      AND "resolved_by_membership_id" IS NULL
      AND "resolved_by_name" IS NULL
    )
    OR (
      "resolved_at" IS NOT NULL
      AND "decision_action" IN ('APPROVE', 'REJECT')
      AND "decision_reason" IS NOT NULL
      AND char_length("decision_reason") BETWEEN 1 AND 500
    )
  );

CREATE INDEX "compliance_cases_tenant_queued"
  ON "app"."compliance_cases" ("main_agent_id", "queued_at");

CREATE OR REPLACE FUNCTION "app"."compliance_case_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id
     OR NEW.remittance_id IS DISTINCT FROM OLD.remittance_id
     OR NEW.triggers IS DISTINCT FROM OLD.triggers
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.queued_at IS DISTINCT FROM OLD.queued_at
     OR NEW.submitted_by_membership_id IS DISTINCT FROM OLD.submitted_by_membership_id
     OR NEW.submitted_by_name IS DISTINCT FROM OLD.submitted_by_name
     OR NEW.transfer_reference IS DISTINCT FROM OLD.transfer_reference
     OR NEW.transfer_revision IS DISTINCT FROM OLD.transfer_revision
     OR NEW.principal_minor IS DISTINCT FROM OLD.principal_minor
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.purpose_code IS DISTINCT FROM OLD.purpose_code
     OR NEW.purpose_label IS DISTINCT FROM OLD.purpose_label
     OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
     OR NEW.receiver_name IS DISTINCT FROM OLD.receiver_name
     OR NEW.origin_country IS DISTINCT FROM OLD.origin_country
     OR NEW.origin_region IS DISTINCT FROM OLD.origin_region
     OR NEW.destination_country IS DISTINCT FROM OLD.destination_country
     OR NEW.destination_region IS DISTINCT FROM OLD.destination_region
     OR NEW.corridor_code IS DISTINCT FROM OLD.corridor_code
     OR NEW.sending_branch_id IS DISTINCT FROM OLD.sending_branch_id
     OR NEW.sending_branch_name IS DISTINCT FROM OLD.sending_branch_name
     OR NEW.sending_branch_country IS DISTINCT FROM OLD.sending_branch_country
     OR NEW.sending_locality IS DISTINCT FROM OLD.sending_locality
     OR NEW.sending_timezone IS DISTINCT FROM OLD.sending_timezone
     OR NEW.compliance_timezone IS DISTINCT FROM OLD.compliance_timezone
     OR NEW.regional_rule_id IS DISTINCT FROM OLD.regional_rule_id
     OR NEW.regional_version IS DISTINCT FROM OLD.regional_version
     OR NEW.single_rule_id IS DISTINCT FROM OLD.single_rule_id
     OR NEW.single_version IS DISTINCT FROM OLD.single_version
     OR NEW.monthly_rule_id IS DISTINCT FROM OLD.monthly_rule_id
     OR NEW.monthly_version IS DISTINCT FROM OLD.monthly_version
     OR NEW.individual_limit_id IS DISTINCT FROM OLD.individual_limit_id
     OR NEW.individual_version IS DISTINCT FROM OLD.individual_version
     OR NEW.threshold_source IS DISTINCT FROM OLD.threshold_source THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.first_review_at IS NOT NULL AND NEW.first_review_at IS DISTINCT FROM OLD.first_review_at THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.assigned_to_name IS DISTINCT FROM OLD.assigned_to_name
     AND NEW.assigned_to_membership_id IS NOT DISTINCT FROM OLD.assigned_to_membership_id THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (
       (OLD.status = 'OPEN' AND NEW.status IN ('INFORMATION_REQUESTED', 'APPROVED', 'REJECTED'))
       OR (OLD.status = 'INFORMATION_REQUESTED' AND NEW.status IN ('OPEN', 'APPROVED', 'REJECTED'))
     ) THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IN ('APPROVED', 'REJECTED') AND OLD.status NOT IN ('APPROVED', 'REJECTED') THEN
    IF NEW.resolved_at IS NULL
       OR NEW.decision_reason IS NULL
       OR NEW.decision_action IS NULL
       OR (NEW.status = 'APPROVED' AND NEW.decision_action IS DISTINCT FROM 'APPROVE')
       OR (NEW.status = 'REJECTED' AND NEW.decision_action IS DISTINCT FROM 'REJECT') THEN
      RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.resolved_at IS NOT NULL OR NEW.decision_action IS NOT NULL OR NEW.decision_reason IS NOT NULL
        OR NEW.resolved_by_membership_id IS NOT NULL OR NEW.resolved_by_name IS NOT NULL THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.assigned_to_membership_id IS NOT DISTINCT FROM OLD.assigned_to_membership_id
     AND NEW.assigned_to_name IS NOT DISTINCT FROM OLD.assigned_to_name
     AND NEW.first_review_at IS NOT DISTINCT FROM OLD.first_review_at
     AND NEW.resolved_at IS NOT DISTINCT FROM OLD.resolved_at THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "app"."compliance_case_events" DROP CONSTRAINT "compliance_case_events_action";
ALTER TABLE "app"."compliance_case_events" DROP CONSTRAINT "compliance_case_events_reason";
ALTER TABLE "app"."compliance_case_events" ALTER COLUMN "reason" DROP NOT NULL;
ALTER TABLE "app"."compliance_case_events" ALTER COLUMN "actor_user_id" DROP NOT NULL;
ALTER TABLE "app"."compliance_case_events"
  ADD COLUMN "actor_membership_id" UUID,
  ADD COLUMN "actor_kind" TEXT NOT NULL DEFAULT 'USER',
  ADD COLUMN "actor_display_name" TEXT;
ALTER TABLE "app"."compliance_case_events"
  ADD CONSTRAINT "compliance_case_events_actor_membership_fkey"
    FOREIGN KEY ("actor_membership_id") REFERENCES "app"."memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "compliance_case_events_action"
    CHECK ("action" IN (
      'QUEUED', 'ASSIGNED', 'REASSIGNED', 'REVIEW_STARTED',
      'REQUEST_INFORMATION', 'INFORMATION_RECEIVED', 'APPROVE', 'REJECT'
    )),
  ADD CONSTRAINT "compliance_case_events_reason"
    CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 500),
  ADD CONSTRAINT "compliance_case_events_decision_reason"
    CHECK (
      "action" NOT IN ('APPROVE', 'REJECT', 'REQUEST_INFORMATION', 'INFORMATION_RECEIVED')
      OR "reason" IS NOT NULL
    ),
  ADD CONSTRAINT "compliance_case_events_actor_kind"
    CHECK (
      ("actor_kind" = 'SYSTEM' AND "actor_user_id" IS NULL AND "actor_membership_id" IS NULL)
      OR ("actor_kind" = 'USER' AND "actor_user_id" IS NOT NULL)
    );

CREATE UNIQUE INDEX "compliance_case_events_one_queue"
  ON "app"."compliance_case_events" ("case_id")
  WHERE "action" = 'QUEUED';

CREATE INDEX "compliance_case_events_case_time"
  ON "app"."compliance_case_events" ("case_id", "created_at");

CREATE FUNCTION "app"."compliance_actor_membership"(p_actor uuid, p_tenant uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT membership.id
  FROM app.memberships AS membership
  JOIN app.app_users AS person ON person.id = membership.app_user_id
  JOIN app.sub_agents AS branch ON branch.id = membership.sub_agent_id
  JOIN app.main_agents AS tenant ON tenant.id = membership.main_agent_id
  WHERE membership.app_user_id = p_actor
    AND membership.main_agent_id = p_tenant
    AND membership.deactivated_at IS NULL
    AND person.disabled_at IS NULL
    AND branch.deactivated_at IS NULL
    AND tenant.deactivated_at IS NULL
  ORDER BY CASE WHEN membership.role = 'OPERATOR' THEN 0 ELSE 1 END, membership.created_at
  LIMIT 1
$$;

CREATE FUNCTION "app"."compliance_record_activity"(
  p_case uuid,
  p_actor uuid,
  p_membership uuid,
  p_action text,
  p_reason text,
  p_at timestamptz,
  p_rechecked boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  evaluation app.sender_limit_evaluations;
  actor_name text;
  kind text;
  source text;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_action NOT IN (
    'QUEUED', 'ASSIGNED', 'REASSIGNED', 'REVIEW_STARTED',
    'REQUEST_INFORMATION', 'INFORMATION_RECEIVED', 'APPROVE', 'REJECT'
  ) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_actor IS NULL THEN
    kind := 'SYSTEM';
    IF p_membership IS NOT NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    kind := 'USER';
    SELECT display_name INTO actor_name FROM app.app_users WHERE id = p_actor;
    IF p_membership IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM app.memberships
      WHERE id = p_membership
        AND app_user_id = p_actor
        AND main_agent_id = case_row.main_agent_id
    ) THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  SELECT * INTO evaluation
  FROM app.sender_limit_evaluations
  WHERE remittance_id = case_row.remittance_id;
  IF evaluation.id IS NULL THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  source := COALESCE(case_row.threshold_source, app.compliance_threshold_source(evaluation.id));
  INSERT INTO app.compliance_case_events (
    case_id, actor_user_id, actor_membership_id, actor_kind, actor_display_name,
    action, reason, transfer_revision, prior_counted_minor, projected_total_minor,
    triggers, threshold_source, month_start, rechecked, created_at
  ) VALUES (
    p_case, p_actor, p_membership, kind, actor_name,
    p_action, NULLIF(btrim(p_reason), ''), evaluation.transfer_revision,
    evaluation.prior_counted_minor, evaluation.projected_total_minor, evaluation.triggers,
    source, evaluation.month_start, COALESCE(p_rechecked, false), COALESCE(p_at, clock_timestamp())
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_awaiting_minutes"(p_case uuid, p_resolved timestamptz)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  event record;
  opened timestamptz;
  total interval := interval '0';
  closed_at timestamptz;
BEGIN
  FOR event IN
    SELECT action, created_at
    FROM app.compliance_case_events
    WHERE case_id = p_case
      AND action IN ('REQUEST_INFORMATION', 'INFORMATION_RECEIVED', 'APPROVE', 'REJECT')
    ORDER BY created_at, id
  LOOP
    IF event.action = 'REQUEST_INFORMATION' AND opened IS NULL THEN
      opened := event.created_at;
    ELSIF opened IS NOT NULL AND event.action IN ('INFORMATION_RECEIVED', 'APPROVE', 'REJECT') THEN
      total := total + (event.created_at - opened);
      opened := NULL;
    END IF;
  END LOOP;
  IF opened IS NOT NULL THEN
    closed_at := COALESCE(p_resolved, clock_timestamp());
    IF closed_at > opened THEN
      total := total + (closed_at - opened);
    END IF;
  END IF;
  RETURN round((extract(epoch FROM total) / 60.0)::numeric, 6);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."sender_limit_decide"(p_remit uuid, p_confirm boolean)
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
  queued_at timestamptz;
  case_id uuid;
  sender_customer app.customers;
  receiver_customer app.customers;
  remit app.remittances;
  hold_membership uuid;
  submitter uuid;
  submitter_name text;
  branch_id uuid;
  branch_name text;
  branch_country text;
  branch_locality text;
  branch_zone text;
  origin_country text;
  destination_country text;
  compliance_zone text;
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
    queued_at := clock_timestamp();
    SELECT * INTO remit FROM app.remittances WHERE id = p_remit;
    SELECT * INTO sender_customer FROM app.customers WHERE id = remit.sender_customer_id;
    SELECT * INTO receiver_customer FROM app.customers WHERE id = remit.receiver_customer_id;
    SELECT compliance_timezone INTO compliance_zone FROM app.main_agents WHERE id = remit.main_agent_id;
    SELECT hold.membership_id INTO hold_membership
    FROM app.funding_holds AS hold
    WHERE hold.remittance_id = p_remit AND hold.status = 'OPEN'
    LIMIT 1;
    IF hold_membership IS NOT NULL THEN
      SELECT branch.id, branch.name, NULLIF(btrim(branch.country_code), ''), branch.locality, NULLIF(btrim(branch.timezone), '')
        INTO branch_id, branch_name, branch_country, branch_locality, branch_zone
      FROM app.sub_agents AS branch
      JOIN app.memberships AS membership ON membership.sub_agent_id = branch.id
      WHERE membership.id = hold_membership;
      SELECT membership.app_user_id, person.display_name INTO submitter, submitter_name
      FROM app.memberships AS membership
      JOIN app.app_users AS person ON person.id = membership.app_user_id
      WHERE membership.id = hold_membership;
    END IF;
    IF submitter IS NULL THEN
      submitter := remit.actor_user_id;
      SELECT display_name INTO submitter_name FROM app.app_users WHERE id = submitter;
    END IF;
    origin_country := NULLIF(btrim(sender_customer.residence_country), '');
    destination_country := NULLIF(btrim(receiver_customer.residence_country), '');
    INSERT INTO app.compliance_cases (
      main_agent_id, remittance_id, triggers, created_at,
      submitted_at, queued_at, submitted_by_membership_id, submitted_by_name,
      transfer_reference, transfer_revision, principal_minor, currency_code,
      purpose_code, purpose_label, sender_name, receiver_name,
      origin_country, origin_region, destination_country, destination_region, corridor_code,
      sending_branch_id, sending_branch_name, sending_branch_country, sending_locality,
      sending_timezone, compliance_timezone,
      regional_rule_id, regional_version, single_rule_id, single_version,
      monthly_rule_id, monthly_version, individual_limit_id, individual_version,
      threshold_source
    ) VALUES (
      remit.main_agent_id, p_remit, trigger_codes, queued_at,
      queued_at, queued_at, hold_membership, submitter_name,
      remit.transfer_reference, revision, remit.source_amount_minor, remit.currency_code,
      remit.purpose_code, remit.purpose_label,
      NULLIF(btrim(concat_ws(' ', remit.sender_given_name, remit.sender_family_name)), ''),
      NULLIF(btrim(concat_ws(' ', remit.receiver_given_name, remit.receiver_family_name)), ''),
      origin_country, sender_customer.residence_region, destination_country, receiver_customer.residence_region,
      CASE
        WHEN origin_country IS NOT NULL AND destination_country IS NOT NULL
          THEN origin_country || '-' || destination_country
        ELSE NULL
      END,
      branch_id, branch_name, branch_country, branch_locality,
      branch_zone, NULLIF(btrim(compliance_zone), ''),
      (measured->>'regionalRuleId')::uuid, (measured->>'regionalVersion')::integer,
      (measured->>'singleRuleId')::uuid, (measured->>'singleVersion')::integer,
      (measured->>'monthlyRuleId')::uuid, (measured->>'monthlyVersion')::integer,
      (measured->>'individualLimitId')::uuid, (measured->>'individualVersion')::integer,
      measured->>'thresholdSource'
    )
    ON CONFLICT (remittance_id) DO NOTHING
    RETURNING id INTO case_id;
    IF case_id IS NOT NULL THEN
      PERFORM app.compliance_record_activity(
        case_id, submitter, hold_membership, 'QUEUED', NULL, queued_at, false
      );
    END IF;
  END IF;
  RETURN measured;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."compliance_case_payload"(p_case uuid)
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
  WHERE event.case_id = p_case
    AND event.action IN ('APPROVE', 'REJECT', 'REQUEST_INFORMATION');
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

CREATE OR REPLACE FUNCTION "app"."compliance_decide"(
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
  mem_id uuid;
  actor_name text;
  resolved_at timestamptz;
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
  mem_id := app.compliance_actor_membership(p_actor, case_row.main_agent_id);
  SELECT display_name INTO actor_name FROM app.app_users WHERE id = p_actor;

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
    PERFORM app.compliance_record_activity(p_case, p_actor, mem_id, 'REQUEST_INFORMATION', reason, clock_timestamp(), false);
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
    resolved_at := clock_timestamp();
    UPDATE app.compliance_cases
    SET status = 'REJECTED',
        resolved_at = resolved_at,
        resolved_by_membership_id = mem_id,
        resolved_by_name = actor_name,
        decision_action = 'REJECT',
        decision_reason = reason
    WHERE id = p_case;
    PERFORM app.compliance_record_activity(p_case, p_actor, mem_id, 'REJECT', reason, resolved_at, false);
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

  resolved_at := clock_timestamp();
  UPDATE app.compliance_cases
  SET status = 'APPROVED',
      resolved_at = resolved_at,
      resolved_by_membership_id = mem_id,
      resolved_by_name = actor_name,
      decision_action = 'APPROVE',
      decision_reason = reason
  WHERE id = p_case;
  INSERT INTO app.compliance_case_events (
    case_id, actor_user_id, actor_membership_id, actor_kind, actor_display_name,
    action, reason, transfer_revision,
    prior_counted_minor, projected_total_minor, triggers, threshold_source, month_start, rechecked, created_at
  ) VALUES (
    p_case, p_actor, mem_id, 'USER', actor_name,
    'APPROVE', reason, evaluation.transfer_revision,
    (measured->>'prior')::bigint, (measured->>'projected')::bigint, trigger_codes,
    measured->>'thresholdSource', (measured->>'monthStart')::date, changed, resolved_at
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

CREATE FUNCTION "app"."compliance_case_assign"(p_actor uuid, p_case uuid, p_membership uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  target app.memberships;
  target_name text;
  actor_membership uuid;
  action_name text;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR NOT app.compliance_reviewer(p_actor, case_row.main_agent_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF case_row.status NOT IN ('OPEN', 'INFORMATION_REQUESTED') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO target FROM app.memberships WHERE id = p_membership;
  IF NOT FOUND
     OR target.main_agent_id IS DISTINCT FROM case_row.main_agent_id
     OR target.deactivated_at IS NOT NULL
     OR NOT app.compliance_reviewer(target.app_user_id, case_row.main_agent_id) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.app_users WHERE id = target.app_user_id AND disabled_at IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM app.sub_agents WHERE id = target.sub_agent_id AND deactivated_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = '23514';
  END IF;
  IF case_row.assigned_to_membership_id = p_membership THEN
    RETURN app.compliance_case_payload(p_case);
  END IF;
  SELECT display_name INTO target_name FROM app.app_users WHERE id = target.app_user_id;
  action_name := CASE WHEN case_row.assigned_to_membership_id IS NULL THEN 'ASSIGNED' ELSE 'REASSIGNED' END;
  UPDATE app.compliance_cases
  SET assigned_to_membership_id = p_membership,
      assigned_to_name = target_name
  WHERE id = p_case;
  actor_membership := app.compliance_actor_membership(p_actor, case_row.main_agent_id);
  PERFORM app.compliance_record_activity(
    p_case, p_actor, actor_membership, action_name, 'Assigned to ' || target_name, clock_timestamp(), false
  );
  RETURN app.compliance_case_payload(p_case);
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_start_review"(p_actor uuid, p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  actor_membership uuid;
  started_at timestamptz;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR NOT app.compliance_reviewer(p_actor, case_row.main_agent_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF case_row.status NOT IN ('OPEN', 'INFORMATION_REQUESTED') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.compliance_case_events
    WHERE case_id = p_case AND action = 'REVIEW_STARTED' AND actor_user_id = p_actor
  ) THEN
    RETURN app.compliance_case_payload(p_case);
  END IF;
  started_at := clock_timestamp();
  actor_membership := app.compliance_actor_membership(p_actor, case_row.main_agent_id);
  IF case_row.first_review_at IS NULL THEN
    UPDATE app.compliance_cases SET first_review_at = started_at WHERE id = p_case;
  END IF;
  PERFORM app.compliance_record_activity(
    p_case, p_actor, actor_membership, 'REVIEW_STARTED', NULL, started_at, false
  );
  RETURN app.compliance_case_payload(p_case);
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_receive_information"(p_actor uuid, p_case uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  reason text;
  actor_membership uuid;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR NOT app.compliance_reviewer(p_actor, case_row.main_agent_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  reason := btrim(p_reason);
  IF case_row.status IS DISTINCT FROM 'INFORMATION_REQUESTED'
     OR reason IS NULL
     OR char_length(reason) < 1
     OR char_length(reason) > 500 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  UPDATE app.compliance_cases SET status = 'OPEN' WHERE id = p_case;
  actor_membership := app.compliance_actor_membership(p_actor, case_row.main_agent_id);
  PERFORM app.compliance_record_activity(
    p_case, p_actor, actor_membership, 'INFORMATION_RECEIVED', reason, clock_timestamp(), false
  );
  RETURN app.compliance_case_payload(p_case);
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_received_date"(p_received timestamptz, p_zone text)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF p_zone IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_timezone_names WHERE name = p_zone
  ) THEN
    RETURN (timezone(p_zone, p_received))::date;
  END IF;
  RETURN (p_received AT TIME ZONE 'UTC')::date;
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_report_facts"(p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  case_row app.compliance_cases;
  remit app.remittances;
  evaluation app.sender_limit_evaluations;
  received timestamptz;
  resolved timestamptz;
  principal bigint;
  currency text;
  triggers text[];
  trigger_label text;
  officer_name text;
  officer_id uuid;
  elapsed numeric;
  queue_wait numeric;
  awaiting numeric;
  kind text;
  from_label text;
  to_label text;
BEGIN
  SELECT * INTO case_row FROM app.compliance_cases WHERE id = p_case;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO remit FROM app.remittances WHERE id = case_row.remittance_id;
  SELECT * INTO evaluation
  FROM app.sender_limit_evaluations
  WHERE remittance_id = case_row.remittance_id
  ORDER BY
    CASE
      WHEN case_row.transfer_revision IS NOT NULL AND transfer_revision = case_row.transfer_revision THEN 0
      ELSE 1
    END,
    transfer_revision DESC
  LIMIT 1;
  received := case_row.queued_at;
  resolved := case_row.resolved_at;
  principal := COALESCE(case_row.principal_minor, evaluation.principal_minor);
  currency := COALESCE(NULLIF(btrim(case_row.currency_code), ''), NULLIF(btrim(evaluation.currency_code), ''));
  triggers := COALESCE(case_row.triggers, evaluation.triggers);
  SELECT string_agg(value, ', ' ORDER BY ordinality) INTO trigger_label
  FROM jsonb_array_elements_text(app.compliance_trigger_labels(triggers)) WITH ORDINALITY AS item(value, ordinality);
  officer_name := case_row.resolved_by_name;
  officer_id := case_row.resolved_by_membership_id;
  IF officer_name IS NULL AND resolved IS NULL THEN
    officer_name := case_row.assigned_to_name;
    officer_id := case_row.assigned_to_membership_id;
  END IF;
  IF received IS NULL THEN
    elapsed := NULL;
    kind := 'unknown';
  ELSIF case_row.status IN ('APPROVED', 'REJECTED') AND resolved IS NULL THEN
    elapsed := NULL;
    kind := 'unknown';
  ELSIF resolved IS NULL THEN
    elapsed := round((extract(epoch FROM (clock_timestamp() - received)) / 60.0)::numeric, 6);
    kind := 'open';
  ELSE
    elapsed := round((extract(epoch FROM (resolved - received)) / 60.0)::numeric, 6);
    kind := 'resolved';
  END IF;
  IF case_row.first_review_at IS NULL OR received IS NULL THEN
    queue_wait := NULL;
  ELSE
    queue_wait := round((extract(epoch FROM (case_row.first_review_at - received)) / 60.0)::numeric, 6);
  END IF;
  awaiting := app.compliance_awaiting_minutes(p_case, resolved);
  from_label := CASE
    WHEN case_row.sending_branch_name IS NOT NULL AND case_row.origin_country IS NOT NULL
      THEN case_row.sending_branch_name || ' (' || btrim(case_row.origin_country) || ')'
    WHEN case_row.sending_branch_name IS NOT NULL THEN case_row.sending_branch_name
    WHEN case_row.origin_country IS NOT NULL THEN btrim(case_row.origin_country)
    ELSE NULL
  END;
  to_label := NULLIF(btrim(case_row.destination_country), '');
  RETURN jsonb_build_object(
    'caseId', case_row.id,
    'remittanceId', case_row.remittance_id,
    'mainAgentId', case_row.main_agent_id,
    'transferReference', COALESCE(case_row.transfer_reference, remit.transfer_reference),
    'fromLabel', from_label,
    'toLabel', to_label,
    'senderName', COALESCE(
      case_row.sender_name,
      NULLIF(btrim(concat_ws(' ', remit.sender_given_name, remit.sender_family_name)), '')
    ),
    'receiverName', COALESCE(
      case_row.receiver_name,
      NULLIF(btrim(concat_ws(' ', remit.receiver_given_name, remit.receiver_family_name)), '')
    ),
    'originCountry', NULLIF(btrim(case_row.origin_country), ''),
    'originRegion', case_row.origin_region,
    'destinationCountry', NULLIF(btrim(case_row.destination_country), ''),
    'destinationRegion', case_row.destination_region,
    'corridorCode', case_row.corridor_code,
    'sendingBranchId', case_row.sending_branch_id,
    'sendingBranchName', case_row.sending_branch_name,
    'sendingBranchCountry', NULLIF(btrim(case_row.sending_branch_country), ''),
    'sendingLocality', case_row.sending_locality,
    'amountMinor', principal,
    'currencyCode', currency,
    'purposeCode', COALESCE(case_row.purpose_code, evaluation.purpose_code),
    'purposeLabel', COALESCE(case_row.purpose_label, evaluation.purpose_label),
    'triggers', app.compliance_trigger_labels(triggers),
    'triggerLabel', trigger_label,
    'transferRevision', COALESCE(case_row.transfer_revision, evaluation.transfer_revision),
    'regionalRuleId', COALESCE(case_row.regional_rule_id, evaluation.regional_rule_id),
    'regionalVersion', COALESCE(case_row.regional_version, evaluation.regional_version),
    'singleRuleId', COALESCE(case_row.single_rule_id, evaluation.single_rule_id),
    'singleVersion', COALESCE(case_row.single_version, evaluation.single_version),
    'monthlyRuleId', COALESCE(case_row.monthly_rule_id, evaluation.monthly_rule_id),
    'monthlyVersion', COALESCE(case_row.monthly_version, evaluation.monthly_version),
    'individualLimitId', COALESCE(case_row.individual_limit_id, evaluation.individual_limit_id),
    'individualVersion', COALESCE(case_row.individual_version, evaluation.individual_version),
    'thresholdSource', CASE
      WHEN case_row.threshold_source IS NOT NULL THEN case_row.threshold_source
      WHEN evaluation.id IS NOT NULL THEN app.compliance_threshold_source(evaluation.id)
      ELSE NULL
    END,
    'status', case_row.status,
    'submittedByMembershipId', case_row.submitted_by_membership_id,
    'submittedByName', case_row.submitted_by_name,
    'assignedToMembershipId', case_row.assigned_to_membership_id,
    'assignedToName', case_row.assigned_to_name,
    'officerMembershipId', officer_id,
    'officerName', officer_name,
    'resolvedByMembershipId', CASE WHEN resolved IS NULL THEN NULL ELSE case_row.resolved_by_membership_id END,
    'resolvedByName', CASE WHEN resolved IS NULL THEN NULL ELSE case_row.resolved_by_name END,
    'decisionAction', case_row.decision_action,
    'decisionReason', case_row.decision_reason,
    'submittedAt', case_row.submitted_at,
    'queuedAt', received,
    'receivedAt', received,
    'firstReviewAt', case_row.first_review_at,
    'resolvedAt', resolved,
    'sendingTimezone', case_row.sending_timezone,
    'complianceTimezone', case_row.compliance_timezone,
    'queueWaitMinutes', queue_wait,
    'awaitingInformationMinutes', awaiting,
    'elapsedMinutes', elapsed,
    'elapsedKind', kind,
    'receivedDateField', 'queued_at'
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_report_detail"(p_actor uuid, p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
  facts jsonb;
  timeline jsonb;
  worked jsonb;
BEGIN
  SELECT main_agent_id INTO tenant FROM app.compliance_cases WHERE id = p_case;
  IF tenant IS NULL OR NOT app.compliance_reviewer(p_actor, tenant) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  facts := app.compliance_case_report_facts(p_case);
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'action', event.action,
      'at', event.created_at,
      'actorKind', event.actor_kind,
      'actorMembershipId', event.actor_membership_id,
      'actorName', COALESCE(event.actor_display_name, person.display_name),
      'reason', event.reason
    ) ORDER BY event.created_at, event.id
  ), '[]'::jsonb) INTO timeline
  FROM app.compliance_case_events AS event
  LEFT JOIN app.app_users AS person ON person.id = event.actor_user_id
  WHERE event.case_id = p_case;
  SELECT COALESCE(jsonb_agg(worker.actor_name ORDER BY worker.first_at), '[]'::jsonb) INTO worked
  FROM (
    SELECT COALESCE(event.actor_display_name, person.display_name) AS actor_name,
           min(event.created_at) AS first_at
    FROM app.compliance_case_events AS event
    LEFT JOIN app.app_users AS person ON person.id = event.actor_user_id
    WHERE event.case_id = p_case
      AND event.action IN (
        'REVIEW_STARTED', 'REASSIGNED', 'REQUEST_INFORMATION', 'INFORMATION_RECEIVED', 'APPROVE', 'REJECT'
      )
    GROUP BY COALESCE(event.actor_display_name, person.display_name)
  ) AS worker;
  RETURN facts || jsonb_build_object(
    'receivedDateLabel', 'Received date uses the time the case was queued, read in the compliance timezone stored on the case.',
    'timeline', timeline,
    'workedBy', worked
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_report"(p_actor uuid, p_query jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  received_from date;
  received_to date;
  status_filter text;
  corridor text;
  branch_id uuid;
  officer_id uuid;
  trigger_code text;
  reference text;
  sort_key text;
  sort_dir text;
  page_limit integer;
  page_offset integer;
  total integer;
  rows jsonb;
BEGIN
  IF NOT app.compliance_reviewer(p_actor, NULL) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  BEGIN
    received_from := NULLIF(p_query->>'receivedFrom', '')::date;
    received_to := NULLIF(p_query->>'receivedTo', '')::date;
  EXCEPTION
    WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END;
  IF received_from IS NOT NULL AND received_to IS NOT NULL AND received_from > received_to THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  status_filter := NULLIF(p_query->>'status', '');
  IF status_filter IS NOT NULL AND status_filter NOT IN ('OPEN', 'INFORMATION_REQUESTED', 'APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  corridor := NULLIF(upper(btrim(p_query->>'corridor')), '');
  branch_id := NULLIF(p_query->>'branchId', '')::uuid;
  officer_id := NULLIF(p_query->>'officerMembershipId', '')::uuid;
  trigger_code := NULLIF(p_query->>'trigger', '');
  IF trigger_code IS NOT NULL AND trigger_code NOT IN ('SINGLE', 'MONTHLY') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  reference := NULLIF(btrim(p_query->>'reference'), '');
  IF reference IS NOT NULL THEN
    reference := replace(replace(replace(reference, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;
  sort_key := COALESCE(NULLIF(p_query->>'sort', ''), 'receivedAt');
  sort_dir := COALESCE(NULLIF(p_query->>'direction', ''), 'desc');
  IF sort_key NOT IN ('receivedAt', 'amount', 'status', 'reference', 'elapsed')
     OR sort_dir NOT IN ('asc', 'desc') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  page_limit := COALESCE((p_query->>'limit')::integer, 50);
  page_offset := COALESCE((p_query->>'offset')::integer, 0);
  IF page_limit < 1 OR page_limit > 100 OR page_offset < 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO total
  FROM app.compliance_cases AS case_row
  WHERE app.compliance_reviewer(p_actor, case_row.main_agent_id)
    AND (status_filter IS NULL OR case_row.status = status_filter)
    AND (corridor IS NULL OR case_row.corridor_code = corridor)
    AND (branch_id IS NULL OR case_row.sending_branch_id = branch_id)
    AND (trigger_code IS NULL OR trigger_code = ANY(case_row.triggers))
    AND (
      reference IS NULL
      OR COALESCE(case_row.transfer_reference, '') ILIKE '%' || reference || '%' ESCAPE '\'
      OR EXISTS (
        SELECT 1 FROM app.remittances AS remit
        WHERE remit.id = case_row.remittance_id
          AND remit.transfer_reference ILIKE '%' || reference || '%' ESCAPE '\'
      )
    )
    AND (received_from IS NULL OR (
      case_row.queued_at IS NOT NULL
      AND app.compliance_case_received_date(case_row.queued_at, case_row.compliance_timezone) >= received_from
    ))
    AND (received_to IS NULL OR (
      case_row.queued_at IS NOT NULL
      AND app.compliance_case_received_date(case_row.queued_at, case_row.compliance_timezone) <= received_to
    ))
    AND (
      officer_id IS NULL
      OR case_row.assigned_to_membership_id = officer_id
      OR case_row.resolved_by_membership_id = officer_id
      OR EXISTS (
        SELECT 1 FROM app.compliance_case_events AS event
        WHERE event.case_id = case_row.id
          AND event.actor_membership_id = officer_id
          AND event.action NOT IN ('QUEUED', 'ASSIGNED')
      )
    );

  SELECT COALESCE(jsonb_agg(app.compliance_case_report_facts(page.id) ORDER BY page.sort_pos), '[]'::jsonb)
    INTO rows
  FROM (
    SELECT case_row.id,
           row_number() OVER (
             ORDER BY
               CASE WHEN sort_key = 'receivedAt' AND sort_dir = 'asc' THEN case_row.queued_at END ASC NULLS LAST,
               CASE WHEN sort_key = 'receivedAt' AND sort_dir = 'desc' THEN case_row.queued_at END DESC NULLS LAST,
               CASE WHEN sort_key = 'amount' AND sort_dir = 'asc' THEN case_row.principal_minor END ASC NULLS LAST,
               CASE WHEN sort_key = 'amount' AND sort_dir = 'desc' THEN case_row.principal_minor END DESC NULLS LAST,
               CASE WHEN sort_key = 'status' AND sort_dir = 'asc' THEN case_row.status END ASC,
               CASE WHEN sort_key = 'status' AND sort_dir = 'desc' THEN case_row.status END DESC,
               CASE WHEN sort_key = 'reference' AND sort_dir = 'asc' THEN COALESCE(case_row.transfer_reference, '') END ASC,
               CASE WHEN sort_key = 'reference' AND sort_dir = 'desc' THEN COALESCE(case_row.transfer_reference, '') END DESC,
               CASE WHEN sort_key = 'elapsed' AND sort_dir = 'asc' THEN
                 CASE
                   WHEN case_row.queued_at IS NULL THEN NULL
                   WHEN case_row.status IN ('APPROVED', 'REJECTED') AND case_row.resolved_at IS NULL THEN NULL
                   ELSE COALESCE(case_row.resolved_at, clock_timestamp()) - case_row.queued_at
                 END
               END ASC NULLS LAST,
               CASE WHEN sort_key = 'elapsed' AND sort_dir = 'desc' THEN
                 CASE
                   WHEN case_row.queued_at IS NULL THEN NULL
                   WHEN case_row.status IN ('APPROVED', 'REJECTED') AND case_row.resolved_at IS NULL THEN NULL
                   ELSE COALESCE(case_row.resolved_at, clock_timestamp()) - case_row.queued_at
                 END
               END DESC NULLS LAST,
               case_row.id ASC
           ) AS sort_pos
    FROM app.compliance_cases AS case_row
    WHERE app.compliance_reviewer(p_actor, case_row.main_agent_id)
      AND (status_filter IS NULL OR case_row.status = status_filter)
      AND (corridor IS NULL OR case_row.corridor_code = corridor)
      AND (branch_id IS NULL OR case_row.sending_branch_id = branch_id)
      AND (trigger_code IS NULL OR trigger_code = ANY(case_row.triggers))
      AND (
        reference IS NULL
        OR COALESCE(case_row.transfer_reference, '') ILIKE '%' || reference || '%' ESCAPE '\'
        OR EXISTS (
          SELECT 1 FROM app.remittances AS remit
          WHERE remit.id = case_row.remittance_id
            AND remit.transfer_reference ILIKE '%' || reference || '%' ESCAPE '\'
        )
      )
      AND (received_from IS NULL OR (
        case_row.queued_at IS NOT NULL
        AND app.compliance_case_received_date(case_row.queued_at, case_row.compliance_timezone) >= received_from
      ))
      AND (received_to IS NULL OR (
        case_row.queued_at IS NOT NULL
        AND app.compliance_case_received_date(case_row.queued_at, case_row.compliance_timezone) <= received_to
      ))
      AND (
        officer_id IS NULL
        OR case_row.assigned_to_membership_id = officer_id
        OR case_row.resolved_by_membership_id = officer_id
        OR EXISTS (
          SELECT 1 FROM app.compliance_case_events AS event
          WHERE event.case_id = case_row.id
            AND event.actor_membership_id = officer_id
            AND event.action NOT IN ('QUEUED', 'ASSIGNED')
        )
      )
    ORDER BY sort_pos
    LIMIT page_limit OFFSET page_offset
  ) AS page;

  RETURN jsonb_build_object(
    'receivedDateField', 'queued_at',
    'receivedDateLabel', 'Received date uses the time the case was queued, read in the compliance timezone stored on the case.',
    'rows', rows,
    'total', total,
    'limit', page_limit,
    'offset', page_offset,
    'sort', sort_key,
    'direction', sort_dir
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_report_export"(p_actor uuid, p_query jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  report jsonb;
  export_query jsonb;
  collected jsonb;
  page_offset integer;
  total integer;
  tenant uuid;
  grant_count integer;
BEGIN
  IF NOT app.compliance_reviewer(p_actor, NULL) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  export_query := COALESCE(p_query, '{}'::jsonb) - 'limit' - 'offset';
  collected := '[]'::jsonb;
  page_offset := 0;
  total := 0;
  LOOP
    report := app.compliance_case_report(
      p_actor,
      export_query || jsonb_build_object('limit', 100, 'offset', page_offset)
    );
    total := (report->>'total')::integer;
    collected := collected || COALESCE(report->'rows', '[]'::jsonb);
    page_offset := page_offset + 100;
    EXIT WHEN page_offset >= total OR jsonb_array_length(COALESCE(report->'rows', '[]'::jsonb)) = 0 OR page_offset > 100000;
  END LOOP;
  SELECT count(*) INTO grant_count FROM app.compliance_review_grants WHERE app_user_id = p_actor;
  IF grant_count = 1 THEN
    SELECT main_agent_id INTO tenant FROM app.compliance_review_grants WHERE app_user_id = p_actor;
  END IF;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    tenant,
    p_actor,
    'compliance_case_report_export',
    'compliance_case_report',
    p_actor,
    jsonb_build_object(
      'receivedDateField', 'queued_at',
      'filters', export_query,
      'rowCount', total,
      'includesDocuments', false,
      'includesPrivateNotes', false
    )
  );
  RETURN jsonb_build_object(
    'receivedDateField', 'queued_at',
    'receivedDateLabel', report->>'receivedDateLabel',
    'rows', (
      SELECT COALESCE(jsonb_agg(item.value - 'timeline' - 'workedBy' ORDER BY item.ordinality), '[]'::jsonb)
      FROM jsonb_array_elements(collected) WITH ORDINALITY AS item(value, ordinality)
    )
  );
END;
$fn$;

CREATE FUNCTION "app"."compliance_case_report_options"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  branches jsonb;
  officers jsonb;
  corridors jsonb;
BEGIN
  IF NOT app.compliance_reviewer(p_actor, NULL) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', branch_id, 'name', branch_name) ORDER BY branch_name), '[]'::jsonb)
    INTO branches
  FROM (
    SELECT DISTINCT case_row.sending_branch_id AS branch_id, case_row.sending_branch_name AS branch_name
    FROM app.compliance_cases AS case_row
    WHERE app.compliance_reviewer(p_actor, case_row.main_agent_id)
      AND case_row.sending_branch_id IS NOT NULL
  ) AS listed;
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('membershipId', membership.id, 'name', person.display_name, 'branchName', branch.name)
    ORDER BY person.display_name
  ), '[]'::jsonb) INTO officers
  FROM app.compliance_review_grants AS grant_row
  JOIN app.memberships AS membership
    ON membership.app_user_id = grant_row.app_user_id
   AND membership.main_agent_id = grant_row.main_agent_id
   AND membership.deactivated_at IS NULL
  JOIN app.app_users AS person ON person.id = membership.app_user_id AND person.disabled_at IS NULL
  JOIN app.sub_agents AS branch ON branch.id = membership.sub_agent_id AND branch.deactivated_at IS NULL
  WHERE app.compliance_reviewer(p_actor, grant_row.main_agent_id);
  SELECT COALESCE(jsonb_agg(corridor ORDER BY corridor), '[]'::jsonb) INTO corridors
  FROM (
    SELECT DISTINCT corridor_code AS corridor
    FROM app.compliance_cases AS case_row
    WHERE app.compliance_reviewer(p_actor, case_row.main_agent_id)
      AND corridor_code IS NOT NULL
  ) AS listed;
  RETURN jsonb_build_object('branches', branches, 'officers', officers, 'corridors', corridors);
END;
$fn$;

INSERT INTO "app"."role_menu_grants" ("role", "href")
SELECT "role", '/desk/compliance/report'
FROM "app"."role_menu_grants"
WHERE "href" = '/desk/compliance'
ON CONFLICT DO NOTHING;

REVOKE ALL ON FUNCTION app.compliance_actor_membership(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_record_activity(uuid, uuid, uuid, text, text, timestamptz, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_awaiting_minutes(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_received_date(timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_report_facts(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_report_detail(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_report(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_report_export(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_report_options(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_assign(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_start_review(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.compliance_case_receive_information(uuid, uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.compliance_case_report_detail(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_report(uuid, jsonb) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_report_export(uuid, jsonb) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_report_options(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_assign(uuid, uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_start_review(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.compliance_case_receive_information(uuid, uuid, text) TO app_runtime;
