-- Destination country limits are configuration. They do not post money,
-- raise a branch cap, or replace regional sender-residence rules.
-- A principal greater than the limit waits for the main agent.
-- An equal principal does not. The comparison matches destinationLimitDecision.

CREATE TABLE "app"."destination_country_limits" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "country_code" CHAR(2) NOT NULL,
  "limit_minor" BIGINT NOT NULL,
  "currency_code" CHAR(3) NOT NULL DEFAULT 'USD',
  "created_by" UUID NOT NULL,
  "updated_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "destination_country_limits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "destination_country_limits_country" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "destination_country_limits_amount" CHECK ("limit_minor" > 0 AND "limit_minor" <= 100000000000),
  CONSTRAINT "destination_country_limits_currency" CHECK ("currency_code" = 'USD')
);

CREATE UNIQUE INDEX "destination_country_limits_country_key"
  ON "app"."destination_country_limits" ("main_agent_id", "country_code");

ALTER TABLE "app"."destination_country_limits"
  ADD CONSTRAINT "destination_country_limits_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_limits_country_fkey"
    FOREIGN KEY ("country_code") REFERENCES "app"."country_catalog" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_limits_currency_fkey"
    FOREIGN KEY ("currency_code") REFERENCES "app"."currencies" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_limits_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_limits_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."destination_country_reviews" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "remittance_id" UUID NOT NULL,
  "country_code" CHAR(2) NOT NULL,
  "limit_minor" BIGINT NOT NULL,
  "principal_minor" BIGINT NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "decided_by" UUID,
  "decided_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "destination_country_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "destination_country_reviews_country" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "destination_country_reviews_currency" CHECK ("currency_code" = 'USD'),
  CONSTRAINT "destination_country_reviews_over" CHECK ("principal_minor" > "limit_minor" AND "limit_minor" > 0),
  CONSTRAINT "destination_country_reviews_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
  CONSTRAINT "destination_country_reviews_shape" CHECK (
    ("status" = 'PENDING' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "reason" IS NULL)
    OR (
      "status" IN ('APPROVED', 'REJECTED')
      AND "decided_by" IS NOT NULL
      AND "decided_at" IS NOT NULL
      AND "reason" IS NOT NULL
      AND char_length("reason") BETWEEN 1 AND 500
      AND "reason" !~ '[[:cntrl:]]'
    )
  )
);

CREATE UNIQUE INDEX "destination_country_reviews_remittance_key"
  ON "app"."destination_country_reviews" ("remittance_id");

CREATE INDEX "destination_country_reviews_queue"
  ON "app"."destination_country_reviews" ("main_agent_id", "status");

ALTER TABLE "app"."destination_country_reviews"
  ADD CONSTRAINT "destination_country_reviews_tenant_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_reviews_remittance_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "destination_country_reviews_decided_by_fkey"
    FOREIGN KEY ("decided_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

REVOKE ALL ON TABLE "app"."destination_country_limits" FROM PUBLIC, app_runtime;
REVOKE ALL ON TABLE "app"."destination_country_reviews" FROM PUBLIC, app_runtime;

CREATE FUNCTION "app"."destination_limit_admin"(p_actor uuid, p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM app.memberships AS membership
    JOIN app.app_users AS person ON person.id = membership.app_user_id
    JOIN app.main_agents AS tenant ON tenant.id = membership.main_agent_id
    WHERE membership.app_user_id = p_actor
      AND membership.main_agent_id = p_tenant
      AND membership.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
      AND membership.access_status = 'ACTIVE'
      AND membership.deactivated_at IS NULL
      AND person.disabled_at IS NULL
      AND tenant.deactivated_at IS NULL
  );
$fn$;

CREATE FUNCTION "app"."destination_country_queue"(p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit app.remittances;
  country text;
  ceiling bigint;
  existing text;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR btrim(remit.currency_code) <> 'USD' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  country := NULLIF(upper(btrim(remit.destination_country)), '');
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  SELECT limit_minor INTO ceiling
  FROM app.destination_country_limits
  WHERE main_agent_id = remit.main_agent_id
    AND country_code = country;
  IF ceiling IS NULL OR remit.source_amount_minor <= ceiling THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  SELECT status INTO existing
  FROM app.destination_country_reviews
  WHERE remittance_id = p_remit;
  IF existing = 'APPROVED' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  IF existing IS NULL THEN
    INSERT INTO app.destination_country_reviews (
      main_agent_id, remittance_id, country_code, limit_minor, principal_minor, currency_code, status
    ) VALUES (
      remit.main_agent_id, p_remit, country, ceiling, remit.source_amount_minor, 'USD', 'PENDING'
    );
  END IF;
  RETURN jsonb_build_object(
    'required', true,
    'countryCode', country,
    'limitMinor', ceiling,
    'principalMinor', remit.source_amount_minor
  );
END;
$fn$;

CREATE FUNCTION "app"."destination_country_limits_read"(p_actor uuid, p_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF NOT app.destination_limit_admin(p_actor, p_tenant) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN jsonb_build_object(
    'limits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'countryCode', btrim(limit_row.country_code),
        'countryName', country.name,
        'limitMinor', limit_row.limit_minor,
        'currencyCode', btrim(limit_row.currency_code)
      ) ORDER BY country.name)
      FROM app.destination_country_limits AS limit_row
      JOIN app.country_catalog AS country ON country.code = limit_row.country_code
      WHERE limit_row.main_agent_id = p_tenant
    ), '[]'::jsonb),
    'reviews', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', review.id,
        'remittanceId', remit.id,
        'transferReference', remit.transfer_reference,
        'senderName', COALESCE(NULLIF(btrim(concat_ws(' ', remit.sender_given_name, remit.sender_family_name)), ''), 'Name unavailable'),
        'receiverName', COALESCE(NULLIF(btrim(concat_ws(' ', remit.receiver_given_name, remit.receiver_family_name)), ''), 'Name unavailable'),
        'countryCode', btrim(review.country_code),
        'countryName', COALESCE(country.name, btrim(review.country_code)),
        'principalMinor', review.principal_minor,
        'limitMinor', review.limit_minor,
        'currencyCode', btrim(review.currency_code),
        'createdAt', review.created_at
      ) ORDER BY review.created_at)
      FROM app.destination_country_reviews AS review
      JOIN app.remittances AS remit ON remit.id = review.remittance_id
      LEFT JOIN app.country_catalog AS country ON country.code = review.country_code
      WHERE review.main_agent_id = p_tenant
        AND remit.status = 'PENDING_COMPLIANCE'
        AND (
          review.status = 'PENDING'
          OR (
            review.status = 'APPROVED'
            AND NOT EXISTS (
              SELECT 1 FROM app.compliance_cases AS compliance_case
              WHERE compliance_case.remittance_id = remit.id
                AND compliance_case.status IN ('OPEN', 'INFORMATION_REQUESTED')
            )
          )
        )
    ), '[]'::jsonb)
  );
END;
$fn$;

CREATE FUNCTION "app"."destination_country_limit_save"(
  p_actor uuid,
  p_tenant uuid,
  p_country text,
  p_limit bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  limit_id uuid;
BEGIN
  IF NOT app.destination_limit_admin(p_actor, p_tenant) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  country := upper(btrim(p_country));
  IF country !~ '^[A-Z]{2}$'
     OR p_limit IS NULL
     OR p_limit <= 0
     OR p_limit > 100000000000
     OR NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE code = country) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.destination_country_limits (
    main_agent_id, country_code, limit_minor, currency_code, created_by, updated_by
  ) VALUES (
    p_tenant, country, p_limit, 'USD', p_actor, p_actor
  )
  ON CONFLICT (main_agent_id, country_code) DO UPDATE
  SET limit_minor = EXCLUDED.limit_minor,
      updated_by = EXCLUDED.updated_by,
      updated_at = clock_timestamp()
  RETURNING id INTO limit_id;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_tenant, p_actor, 'destination_country_limit.save', 'destination_country_limit', limit_id,
    jsonb_build_object('countryCode', country, 'limitMinor', p_limit, 'currencyCode', 'USD')
  );
  RETURN app.destination_country_limits_read(p_actor, p_tenant);
END;
$fn$;

CREATE FUNCTION "app"."destination_country_limit_remove"(p_actor uuid, p_tenant uuid, p_country text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  limit_id uuid;
BEGIN
  IF NOT app.destination_limit_admin(p_actor, p_tenant) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  country := upper(btrim(p_country));
  DELETE FROM app.destination_country_limits
  WHERE main_agent_id = p_tenant AND country_code = country
  RETURNING id INTO limit_id;
  IF limit_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_tenant, p_actor, 'destination_country_limit.remove', 'destination_country_limit', limit_id,
    jsonb_build_object('countryCode', country, 'currencyCode', 'USD')
  );
  RETURN app.destination_country_limits_read(p_actor, p_tenant);
END;
$fn$;

CREATE FUNCTION "app"."destination_country_preview"(
  p_actor uuid,
  p_tenant uuid,
  p_country text,
  p_principal bigint,
  p_currency text
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  currency text;
  ceiling bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM app.memberships AS membership
    JOIN app.app_users AS person ON person.id = membership.app_user_id
    JOIN app.main_agents AS tenant ON tenant.id = membership.main_agent_id
    WHERE membership.app_user_id = p_actor
      AND membership.main_agent_id = p_tenant
      AND membership.access_status = 'ACTIVE'
      AND membership.deactivated_at IS NULL
      AND person.disabled_at IS NULL
      AND tenant.deactivated_at IS NULL
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  country := upper(btrim(p_country));
  currency := upper(btrim(p_currency));
  IF country !~ '^[A-Z]{2}$'
     OR currency !~ '^[A-Z]{3}$'
     OR p_principal IS NULL
     OR p_principal <= 0
     OR p_principal > 100000000000 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF currency <> 'USD' THEN
    RETURN jsonb_build_object(
      'restricted', false,
      'exceeded', false,
      'limitMinor', NULL,
      'currencyCode', currency
    );
  END IF;
  SELECT limit_minor INTO ceiling
  FROM app.destination_country_limits
  WHERE main_agent_id = p_tenant AND country_code = country;
  RETURN jsonb_build_object(
    'restricted', ceiling IS NOT NULL,
    'exceeded', ceiling IS NOT NULL AND p_principal > ceiling,
    'limitMinor', ceiling,
    'currencyCode', 'USD'
  );
END;
$fn$;

CREATE FUNCTION "app"."destination_country_decide"(
  p_actor uuid,
  p_review uuid,
  p_action text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  review app.destination_country_reviews;
  remit app.remittances;
  reason text;
  owner uuid;
  mem_id uuid;
  actor_name text;
  case_id uuid;
  release jsonb;
  notice text;
  enqueued boolean := false;
BEGIN
  SELECT * INTO review FROM app.destination_country_reviews WHERE id = p_review FOR UPDATE;
  IF NOT FOUND OR NOT app.destination_limit_admin(p_actor, review.main_agent_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  reason := btrim(p_reason);
  IF p_action NOT IN ('APPROVE', 'REJECT')
     OR reason IS NULL
     OR char_length(reason) < 1
     OR char_length(reason) > 500
     OR reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO remit FROM app.remittances WHERE id = review.remittance_id FOR UPDATE;
  IF remit.status <> 'PENDING_COMPLIANCE' OR review.status NOT IN ('PENDING', 'APPROVED') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF review.status = 'APPROVED' AND p_action = 'REJECT' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF p_actor = remit.actor_user_id OR EXISTS (
    SELECT 1
    FROM app.funding_holds AS hold
    JOIN app.memberships AS membership ON membership.id = hold.membership_id
    WHERE hold.remittance_id = remit.id
      AND hold.status = 'OPEN'
      AND membership.app_user_id = p_actor
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT membership.id INTO mem_id
  FROM app.memberships AS membership
  WHERE membership.app_user_id = p_actor
    AND membership.main_agent_id = review.main_agent_id
    AND membership.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
    AND membership.access_status = 'ACTIVE'
    AND membership.deactivated_at IS NULL
  LIMIT 1;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT display_name INTO actor_name FROM app.app_users WHERE id = p_actor;

  IF p_action = 'REJECT' THEN
    SELECT membership.app_user_id INTO owner
    FROM app.funding_holds AS hold
    JOIN app.memberships AS membership ON membership.id = hold.membership_id
    WHERE hold.remittance_id = remit.id AND hold.status = 'OPEN';
    IF owner IS NULL THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    PERFORM app.finance_release(owner, remit.id, 'country-limit-reject-' || p_review::text);
    PERFORM app.sender_usage_release(remit.id);
    UPDATE app.destination_country_reviews
    SET status = 'REJECTED', reason = reason, decided_by = p_actor, decided_at = clock_timestamp()
    WHERE id = p_review;
    UPDATE app.compliance_cases
    SET status = 'REJECTED',
        resolved_at = clock_timestamp(),
        resolved_by_membership_id = mem_id,
        resolved_by_name = actor_name,
        decision_action = 'REJECT',
        decision_reason = reason
    WHERE remittance_id = remit.id
      AND status IN ('OPEN', 'INFORMATION_REQUESTED')
    RETURNING id INTO case_id;
    IF case_id IS NOT NULL THEN
      PERFORM app.compliance_record_activity(case_id, p_actor, mem_id, 'REJECT', reason, clock_timestamp(), false);
    END IF;
    INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      review.main_agent_id, p_actor, 'destination_country_review.reject', 'destination_country_review', p_review,
      jsonb_build_object(
        'countryCode', btrim(review.country_code),
        'limitMinor', review.limit_minor,
        'principalMinor', review.principal_minor,
        'currencyCode', 'USD',
        'decision', 'REJECTED'
      )
    );
    RETURN jsonb_build_object(
      'result', 'rejected',
      'enqueued', false,
      'notice', 'Rejected. The transfer is cancelled and the reserved amount is released.',
      'reviewId', p_review
    );
  END IF;

  UPDATE app.destination_country_reviews
  SET status = 'APPROVED', reason = reason, decided_by = p_actor, decided_at = clock_timestamp()
  WHERE id = p_review;
  release := app.transfer_release_gate(remit.id);
  enqueued := COALESCE((release->>'enqueued')::boolean, false);
  notice := NULLIF(release->>'notice', '');
  IF NOT enqueued AND notice IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM app.compliance_cases
      WHERE remittance_id = remit.id AND status IN ('OPEN', 'INFORMATION_REQUESTED')
    ) THEN
      notice := 'Approved for this destination. Compliance review is still open.';
    ELSE
      notice := 'Approved. The transfer is not ready to pay out.';
    END IF;
  END IF;
  IF enqueued THEN
    notice := 'Approved. The transfer can be paid out. Approval is not payment.';
  END IF;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    review.main_agent_id, p_actor, 'destination_country_review.approve', 'destination_country_review', p_review,
    jsonb_build_object(
      'countryCode', btrim(review.country_code),
      'limitMinor', review.limit_minor,
      'principalMinor', review.principal_minor,
      'currencyCode', 'USD',
      'decision', 'APPROVED',
      'enqueued', enqueued
    )
  );
  RETURN jsonb_build_object(
    'result', 'approved',
    'enqueued', enqueued,
    'notice', notice,
    'reviewId', p_review
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_release_state"(p_remit uuid)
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
  IF EXISTS (
    SELECT 1 FROM app.destination_country_reviews
    WHERE remittance_id = p_remit AND status = 'PENDING'
  ) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'enqueued', false,
      'notice', 'Pending main-agent review'
    );
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.destination_country_reviews
    WHERE remittance_id = p_remit AND status = 'REJECTED'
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
  country_review jsonb;
  country_required boolean;
  notice text;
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

  country_review := app.destination_country_queue(p_remit);
  country_required := COALESCE((country_review->>'required')::boolean, false);
  IF measured->>'outcome' = 'PENDING_COMPLIANCE' OR country_required THEN
    UPDATE app.remittances
    SET status = 'PENDING_COMPLIANCE', updated_at = clock_timestamp()
    WHERE id = p_remit;
    notice := CASE
      WHEN measured->>'outcome' = 'PENDING_COMPLIANCE' AND country_required THEN
        'Pending compliance review and main-agent approval. The receiver cannot collect until both approve.'
      WHEN country_required THEN
        'Pending main-agent review. The receiver cannot collect until the main agent approves.'
      ELSE
        'Pending compliance review'
    END;
    response := jsonb_build_object(
      'id', p_remit,
      'status', 'PENDING_COMPLIANCE',
      'decision', CASE WHEN country_required AND measured->>'outcome' IS DISTINCT FROM 'PENDING_COMPLIANCE'
        THEN 'REQUIRE_MAIN_AGENT' ELSE 'REQUIRE_APPROVAL' END,
      'notice', notice,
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

CREATE OR REPLACE FUNCTION "app"."transaction_table_names"()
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

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('MAIN_AGENT_ADMIN', '/agent/restricted-countries')
ON CONFLICT DO NOTHING;

REVOKE ALL ON FUNCTION "app"."destination_limit_admin"(uuid, uuid) FROM PUBLIC, app_runtime;
REVOKE ALL ON FUNCTION "app"."destination_country_queue"(uuid) FROM PUBLIC, app_runtime;
REVOKE ALL ON FUNCTION "app"."destination_country_limits_read"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."destination_country_limit_save"(uuid, uuid, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."destination_country_limit_remove"(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."destination_country_preview"(uuid, uuid, text, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."destination_country_decide"(uuid, uuid, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "app"."destination_country_limits_read"(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."destination_country_limit_save"(uuid, uuid, text, bigint) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."destination_country_limit_remove"(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."destination_country_preview"(uuid, uuid, text, bigint, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."destination_country_decide"(uuid, uuid, text, text) TO app_runtime;
