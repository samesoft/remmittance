-- A destination limit can also carry a monthly cap for that destination country.
-- The month counts this sender's reserved USD principal to that destination only.
-- A send to another country does not add to the cap and does not use the rule.
-- The cap does not create money. An equal total does not wait.

ALTER TABLE "app"."destination_country_limits"
  ADD COLUMN "monthly_limit_minor" BIGINT,
  ADD CONSTRAINT "destination_country_limits_monthly" CHECK (
    "monthly_limit_minor" IS NULL
    OR ("monthly_limit_minor" > 0 AND "monthly_limit_minor" <= 100000000000)
  );

ALTER TABLE "app"."destination_country_reviews"
  ADD COLUMN "monthly_limit_minor" BIGINT,
  ADD COLUMN "prior_minor" BIGINT,
  ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'PER_TRANSACTION';

ALTER TABLE "app"."destination_country_reviews"
  DROP CONSTRAINT "destination_country_reviews_over";

ALTER TABLE "app"."destination_country_reviews"
  ADD CONSTRAINT "destination_country_reviews_trigger" CHECK (
    "trigger" IN ('PER_TRANSACTION', 'MONTHLY', 'BOTH')
  ),
  ADD CONSTRAINT "destination_country_reviews_over" CHECK (
    "limit_minor" > 0
    AND "principal_minor" > 0
    AND (
      (
        "trigger" = 'PER_TRANSACTION'
        AND "principal_minor" > "limit_minor"
        AND "monthly_limit_minor" IS NULL
        AND "prior_minor" IS NULL
      )
      OR (
        "trigger" = 'MONTHLY'
        AND "principal_minor" <= "limit_minor"
        AND "monthly_limit_minor" IS NOT NULL
        AND "monthly_limit_minor" > 0
        AND "prior_minor" IS NOT NULL
        AND "prior_minor" >= 0
        AND "prior_minor" + "principal_minor" > "monthly_limit_minor"
      )
      OR (
        "trigger" = 'BOTH'
        AND "principal_minor" > "limit_minor"
        AND "monthly_limit_minor" IS NOT NULL
        AND "monthly_limit_minor" > 0
        AND "prior_minor" IS NOT NULL
        AND "prior_minor" >= 0
        AND "prior_minor" + "principal_minor" > "monthly_limit_minor"
      )
    )
  );

CREATE FUNCTION "app"."destination_country_month"(p_tenant uuid)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  zone text;
BEGIN
  SELECT compliance_timezone INTO zone FROM app.main_agents WHERE id = p_tenant;
  IF zone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names AS names WHERE names.name = zone) THEN
    RETURN NULL;
  END IF;
  RETURN date_trunc('month', (timezone(zone, clock_timestamp()))::date)::date;
END;
$fn$;

CREATE FUNCTION "app"."destination_country_prior"(
  p_tenant uuid,
  p_sender uuid,
  p_country text,
  p_exclude uuid
) RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  usage_month date;
  country text;
  counted bigint;
BEGIN
  IF p_sender IS NULL THEN
    RETURN NULL;
  END IF;
  country := upper(btrim(p_country));
  IF country !~ '^[A-Z]{2}$' THEN
    RETURN NULL;
  END IF;
  usage_month := app.destination_country_month(p_tenant);
  IF usage_month IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(entry.principal_minor), 0) INTO counted
  FROM app.sender_usage_entries AS entry
  JOIN app.sender_usage_months AS month_row ON month_row.id = entry.usage_month_id
  JOIN app.remittances AS earlier ON earlier.id = entry.remittance_id
  WHERE month_row.main_agent_id = p_tenant
    AND month_row.sender_customer_id = p_sender
    AND month_row.month_start = usage_month
    AND entry.status = 'RESERVED'
    AND (p_exclude IS NULL OR entry.remittance_id <> p_exclude)
    AND upper(btrim(earlier.destination_country)) = country
    AND btrim(earlier.currency_code) = 'USD';
  RETURN counted;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."destination_country_queue"(p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit app.remittances;
  country text;
  per_tx bigint;
  monthly bigint;
  prior bigint;
  existing text;
  over_tx boolean;
  over_month boolean;
  reason text;
  usage_month date;
BEGIN
  SELECT * INTO remit FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR btrim(remit.currency_code) <> 'USD' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  country := NULLIF(upper(btrim(remit.destination_country)), '');
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  SELECT limit_minor, monthly_limit_minor INTO per_tx, monthly
  FROM app.destination_country_limits
  WHERE main_agent_id = remit.main_agent_id
    AND country_code = country;
  IF per_tx IS NULL THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  over_tx := remit.source_amount_minor > per_tx;
  over_month := false;
  prior := NULL;
  IF monthly IS NOT NULL THEN
    usage_month := app.destination_country_month(remit.main_agent_id);
    IF usage_month IS NOT NULL AND remit.sender_customer_id IS NOT NULL THEN
      PERFORM 1
      FROM app.sender_usage_months AS month_row
      WHERE month_row.main_agent_id = remit.main_agent_id
        AND month_row.sender_customer_id = remit.sender_customer_id
        AND month_row.month_start = usage_month
      FOR UPDATE;
    END IF;
    prior := app.destination_country_prior(remit.main_agent_id, remit.sender_customer_id, country, p_remit);
    IF prior IS NULL THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    over_month := prior + remit.source_amount_minor > monthly;
  END IF;
  IF NOT over_tx AND NOT over_month THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  reason := CASE
    WHEN over_tx AND over_month THEN 'BOTH'
    WHEN over_month THEN 'MONTHLY'
    ELSE 'PER_TRANSACTION'
  END;
  SELECT status INTO existing
  FROM app.destination_country_reviews
  WHERE remittance_id = p_remit;
  IF existing = 'APPROVED' THEN
    RETURN jsonb_build_object('required', false);
  END IF;
  IF existing IS NULL THEN
    INSERT INTO app.destination_country_reviews (
      main_agent_id, remittance_id, country_code, limit_minor, principal_minor, currency_code, status,
      monthly_limit_minor, prior_minor, trigger
    ) VALUES (
      remit.main_agent_id,
      p_remit,
      country,
      per_tx,
      remit.source_amount_minor,
      'USD',
      'PENDING',
      CASE WHEN over_month THEN monthly ELSE NULL END,
      CASE WHEN over_month THEN prior ELSE NULL END,
      reason
    );
  END IF;
  RETURN jsonb_build_object(
    'required', true,
    'countryCode', country,
    'limitMinor', per_tx,
    'monthlyLimitMinor', monthly,
    'priorMinor', prior,
    'principalMinor', remit.source_amount_minor,
    'trigger', reason
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."destination_country_limits_read"(p_actor uuid, p_tenant uuid)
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
        'monthlyLimitMinor', limit_row.monthly_limit_minor,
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
        'monthlyLimitMinor', review.monthly_limit_minor,
        'priorMinor', review.prior_minor,
        'trigger', review.trigger,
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

DROP FUNCTION "app"."destination_country_limit_save"(uuid, uuid, text, bigint);

CREATE FUNCTION "app"."destination_country_limit_save"(
  p_actor uuid,
  p_tenant uuid,
  p_country text,
  p_limit bigint,
  p_monthly bigint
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
     OR (p_monthly IS NOT NULL AND (p_monthly <= 0 OR p_monthly > 100000000000))
     OR NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE code = country) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.destination_country_limits (
    main_agent_id, country_code, limit_minor, monthly_limit_minor, currency_code, created_by, updated_by
  ) VALUES (
    p_tenant, country, p_limit, p_monthly, 'USD', p_actor, p_actor
  )
  ON CONFLICT (main_agent_id, country_code) DO UPDATE
  SET limit_minor = EXCLUDED.limit_minor,
      monthly_limit_minor = EXCLUDED.monthly_limit_minor,
      updated_by = EXCLUDED.updated_by,
      updated_at = clock_timestamp()
  RETURNING id INTO limit_id;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_tenant, p_actor, 'destination_country_limit.save', 'destination_country_limit', limit_id,
    jsonb_build_object(
      'countryCode', country,
      'limitMinor', p_limit,
      'monthlyLimitMinor', p_monthly,
      'currencyCode', 'USD'
    )
  );
  RETURN app.destination_country_limits_read(p_actor, p_tenant);
END;
$fn$;

DROP FUNCTION "app"."destination_country_preview"(uuid, uuid, text, bigint, text);

CREATE FUNCTION "app"."destination_country_preview"(
  p_actor uuid,
  p_tenant uuid,
  p_country text,
  p_principal bigint,
  p_currency text,
  p_sender uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  currency text;
  per_tx bigint;
  monthly bigint;
  prior bigint;
  over_tx boolean := false;
  over_month boolean := false;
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
      'perTransactionExceeded', false,
      'monthlyExceeded', false,
      'limitMinor', NULL,
      'monthlyLimitMinor', NULL,
      'priorMinor', NULL,
      'currencyCode', currency
    );
  END IF;
  SELECT limit_minor, monthly_limit_minor INTO per_tx, monthly
  FROM app.destination_country_limits
  WHERE main_agent_id = p_tenant AND country_code = country;
  IF per_tx IS NOT NULL THEN
    over_tx := p_principal > per_tx;
  END IF;
  IF monthly IS NOT NULL AND p_sender IS NOT NULL THEN
    prior := app.destination_country_prior(p_tenant, p_sender, country, NULL);
    over_month := prior IS NOT NULL AND prior + p_principal > monthly;
  END IF;
  RETURN jsonb_build_object(
    'restricted', per_tx IS NOT NULL,
    'exceeded', over_tx OR over_month,
    'perTransactionExceeded', over_tx,
    'monthlyExceeded', over_month,
    'limitMinor', per_tx,
    'monthlyLimitMinor', monthly,
    'priorMinor', prior,
    'currencyCode', 'USD'
  );
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."destination_country_month"(uuid) FROM PUBLIC, app_runtime;
REVOKE ALL ON FUNCTION "app"."destination_country_prior"(uuid, uuid, text, uuid) FROM PUBLIC, app_runtime;
REVOKE ALL ON FUNCTION "app"."destination_country_limit_save"(uuid, uuid, text, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."destination_country_preview"(uuid, uuid, text, bigint, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."destination_country_limit_save"(uuid, uuid, text, bigint, bigint) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."destination_country_preview"(uuid, uuid, text, bigint, text, uuid) TO app_runtime;
