-- Quotes, a configurable commission plan, and the frozen split for one transfer.
-- No production plan or rate is inserted.

CREATE TABLE "app"."commission_plan_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "version_number" INTEGER NOT NULL,
  "platform_bps" INTEGER NOT NULL,
  "pool_bps" INTEGER NOT NULL,
  "sending_sub_agent_bps" INTEGER NOT NULL,
  "paying_agent_bps" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commission_plan_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commission_plan_versions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')),
  CONSTRAINT "commission_plan_versions_bps" CHECK (
    "platform_bps" >= 0 AND "pool_bps" >= 0
    AND "sending_sub_agent_bps" >= 0 AND "paying_agent_bps" >= 0
    AND "platform_bps" + "pool_bps" = 10000
    AND "sending_sub_agent_bps" + "paying_agent_bps" <= 10000
  ),
  CONSTRAINT "commission_plan_versions_published"
    CHECK ("status" <> 'PUBLISHED' OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL AND "published_by" <> "created_by"))
);

CREATE UNIQUE INDEX "commission_plan_versions_number" ON "app"."commission_plan_versions" ("version_number");
CREATE UNIQUE INDEX "commission_plan_versions_one_draft" ON "app"."commission_plan_versions" ((1)) WHERE "status" = 'DRAFT';

ALTER TABLE "app"."commission_plan_versions"
  ADD CONSTRAINT "commission_plan_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "commission_plan_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER "commission_plan_versions_guard"
BEFORE UPDATE OR DELETE ON "app"."commission_plan_versions"
FOR EACH ROW EXECUTE FUNCTION "app"."fee_schedule_guard"();

CREATE TABLE "app"."transfer_quotes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "membership_id" UUID NOT NULL,
  "main_agent_id" UUID NOT NULL,
  "sub_agent_id" UUID NOT NULL,
  "from_country" CHAR(2) NOT NULL,
  "to_country" CHAR(2) NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "principal_minor" BIGINT NOT NULL,
  "fee_minor" BIGINT NOT NULL,
  "total_minor" BIGINT NOT NULL,
  "rate_numerator" INTEGER NOT NULL,
  "rate_denominator" INTEGER NOT NULL,
  "default_version_id" UUID,
  "corridor_version_id" UUID,
  "promotion_id" UUID,
  "grant_id" UUID,
  "plan_id" UUID NOT NULL,
  "platform_minor" BIGINT NOT NULL,
  "sending_main_minor" BIGINT NOT NULL,
  "sending_sub_minor" BIGINT NOT NULL,
  "paying_minor" BIGINT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "remittance_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transfer_quotes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transfer_quotes_amounts" CHECK (
    "principal_minor" > 0 AND "fee_minor" >= 0 AND "total_minor" = "principal_minor" + "fee_minor"
    AND "platform_minor" >= 0 AND "sending_main_minor" >= 0
    AND "sending_sub_minor" >= 0 AND "paying_minor" >= 0
    AND "platform_minor" + "sending_main_minor" + "sending_sub_minor" + "paying_minor" = "fee_minor"
  ),
  CONSTRAINT "transfer_quotes_countries" CHECK ("from_country" ~ '^[A-Z]{2}$' AND "to_country" ~ '^[A-Z]{2}$')
);

CREATE UNIQUE INDEX "transfer_quotes_remittance" ON "app"."transfer_quotes" ("remittance_id") WHERE "remittance_id" IS NOT NULL;

ALTER TABLE "app"."transfer_quotes"
  ADD CONSTRAINT "transfer_quotes_membership_fkey"
    FOREIGN KEY ("membership_id") REFERENCES "app"."memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_quotes_agent_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_quotes_branch_fkey"
    FOREIGN KEY ("sub_agent_id") REFERENCES "app"."sub_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_quotes_plan_fkey"
    FOREIGN KEY ("plan_id") REFERENCES "app"."commission_plan_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_quotes_remittance_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."transfer_commission_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "remittance_id" UUID NOT NULL,
  "role" TEXT NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "sub_agent_id" UUID,
  "earned_at" TIMESTAMPTZ(6),
  CONSTRAINT "transfer_commission_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transfer_commission_lines_role"
    CHECK ("role" IN ('PLATFORM', 'SENDING_MAIN_AGENT', 'SENDING_SUB_AGENT', 'PAYING_AGENT')),
  CONSTRAINT "transfer_commission_lines_status" CHECK ("status" IN ('EXPECTED', 'EARNED', 'SETTLED')),
  CONSTRAINT "transfer_commission_lines_amount" CHECK ("amount_minor" >= 0)
);

CREATE UNIQUE INDEX "transfer_commission_lines_role" ON "app"."transfer_commission_lines" ("remittance_id", "role");

ALTER TABLE "app"."transfer_commission_lines"
  ADD CONSTRAINT "transfer_commission_lines_remittance_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_commission_lines_branch_fkey"
    FOREIGN KEY ("sub_agent_id") REFERENCES "app"."sub_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."commission_line_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.amount_minor IS DISTINCT FROM NEW.amount_minor
     OR OLD.role IS DISTINCT FROM NEW.role
     OR OLD.remittance_id IS DISTINCT FROM NEW.remittance_id THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'EARNED' AND NEW.status = 'EXPECTED' THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'EARNED' AND NEW.status = 'EARNED' AND NEW.sub_agent_id IS DISTINCT FROM OLD.sub_agent_id THEN
    RAISE EXCEPTION 'immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "transfer_commission_lines_guard"
BEFORE UPDATE OR DELETE ON "app"."transfer_commission_lines"
FOR EACH ROW EXECUTE FUNCTION "app"."commission_line_guard"();

CREATE FUNCTION "app"."commission_earn_payout"(p_remit uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
DECLARE
  paying uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.remittances WHERE id = p_remit AND status = 'PAID') THEN
    RETURN;
  END IF;
  SELECT sub_agent_id INTO paying
  FROM app.remittance_agent_participations
  WHERE remittance_id = p_remit AND side = 'PAYOUT'
  LIMIT 1;
  IF paying IS NULL THEN
    RETURN;
  END IF;
  UPDATE app.transfer_commission_lines
  SET status = 'EARNED',
      earned_at = clock_timestamp(),
      sub_agent_id = CASE WHEN role = 'PAYING_AGENT' THEN paying ELSE sub_agent_id END
  WHERE remittance_id = p_remit
    AND status = 'EXPECTED';
END;
$$;

CREATE OR REPLACE FUNCTION "app"."transfer_confirm_payout"(p_remit uuid)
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
  IF hold_state = 'OPEN' AND remit_status IN ('DRAFT', 'PAYOUT_PENDING') THEN
    BEGIN
      PERFORM app.finance_capture(owner, p_remit, 'capture-' || p_remit::text);
    EXCEPTION
      WHEN SQLSTATE '23514' THEN
        NULL;
    END;
    SELECT h.status::text, r.status::text INTO hold_state, remit_status
    FROM app.funding_holds h
    JOIN app.remittances r ON r.id = h.remittance_id
    WHERE h.remittance_id = p_remit;
    IF hold_state = 'OPEN' THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF hold_state = 'CAPTURED' AND remit_status = 'FUNDED' THEN
    PERFORM app.finance_payout(owner, p_remit, 'payout-' || p_remit::text);
  END IF;
  UPDATE app.remittances
  SET provider_resolution = 'CONFIRMED', updated_at = clock_timestamp()
  WHERE id = p_remit AND status = 'PAID';
  PERFORM app.commission_earn_payout(p_remit);
END;
$fn$;

CREATE FUNCTION "app"."fee_format_minor"(p_amount bigint, p_exponent integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_exponent <= 0 THEN p_amount::text
    ELSE (p_amount / power(10, p_exponent)::bigint)::text || '.' ||
      lpad((mod(p_amount, power(10, p_exponent)::bigint))::text, p_exponent, '0')
  END
$$;

CREATE OR REPLACE FUNCTION "app"."receipt_capture"(
  p_main uuid, p_remit uuid, p_type text, p_outlet uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  version_id uuid;
  snap jsonb;
  currency text;
  source_minor bigint;
  fee_amount bigint;
  total_minor bigint;
  exponent integer;
  rate_text text;
BEGIN
  IF p_type NOT IN ('SEND', 'PAYOUT') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO version_id
  FROM app.receipt_issuer_versions
  WHERE main_agent_id = p_main
    AND outlet_sub_agent_id = p_outlet
    AND receipt_type = p_type
    AND status = 'PUBLISHED'
  ORDER BY version_number DESC
  LIMIT 1;
  IF version_id IS NULL THEN
    RAISE EXCEPTION 'issuer_setup_required' USING ERRCODE = '23514';
  END IF;
  snap := app.receipt_build_snapshot(version_id);
  SELECT btrim(r.currency_code), r.source_amount_minor, r.fee_minor, r.total_debit_minor, c.minor_unit_exponent
    INTO currency, source_minor, fee_amount, total_minor, exponent
  FROM app.remittances r
  JOIN app.currencies c ON c.code = r.currency_code
  WHERE r.id = p_remit;
  SELECT CASE
    WHEN q.rate_denominator = 0 THEN NULL
    ELSE trim(to_char((q.rate_numerator::numeric * 100) / q.rate_denominator, 'FM999990.00'))
  END INTO rate_text
  FROM app.transfer_quotes q
  WHERE q.remittance_id = p_remit;
  IF currency IS NOT NULL THEN
    snap := jsonb_set(
      snap,
      '{lines}',
      COALESCE(snap->'lines', '[]'::jsonb) || jsonb_build_array(
        'Send amount ' || currency || ' ' || app.fee_format_minor(source_minor, exponent),
        'Fee ' || COALESCE(rate_text || '% ', '') || currency || ' ' || app.fee_format_minor(fee_amount, exponent),
        'Total to collect ' || currency || ' ' || app.fee_format_minor(total_minor, exponent)
      )
    );
  END IF;
  INSERT INTO app.transfer_receipt_issues (
    main_agent_id, remittance_id, receipt_type, template_version_id, outlet_sub_agent_id, snapshot
  ) VALUES (
    p_main, p_remit, p_type, version_id, p_outlet, snap
  );
  RETURN version_id;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_read_draft"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  response jsonb;
  outlet_id uuid;
  ready boolean := false;
  rate_text text;
BEGIN
  SELECT CASE
    WHEN q.rate_denominator = 0 THEN NULL
    ELSE trim(to_char((q.rate_numerator::numeric * 100) / q.rate_denominator, 'FM999990.9999'))
  END INTO rate_text
  FROM app.transfer_quotes q
  WHERE q.remittance_id = p_remit;
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'feeMinor', fee_minor,
    'totalMinor', total_debit_minor,
    'currencyCode', btrim(currency_code),
    'chargedPercent', rate_text,
    'senderName', sender_given_name || ' ' || sender_family_name,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'reviewed', reviewed_at IS NOT NULL
  ) INTO response
  FROM app.remittances
  WHERE id = p_remit AND actor_user_id = p_actor AND status = 'DRAFT';
  IF response IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.sub_agent_id INTO outlet_id
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  JOIN app.remittances r ON r.id = p_remit AND r.main_agent_id = m.main_agent_id
  WHERE m.app_user_id = p_actor
    AND m.role = 'OPERATOR'
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL
  LIMIT 1;
  IF outlet_id IS NOT NULL THEN
    ready := EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id = outlet_id
        AND receipt_type = 'SEND'
        AND status = 'PUBLISHED'
    );
  END IF;
  RETURN response || jsonb_build_object('sendReceiptReady', ready);
END;
$fn$;

GRANT SELECT, INSERT, UPDATE ON "app"."commission_plan_versions" TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON "app"."transfer_quotes" TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON "app"."transfer_commission_lines" TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."fee_format_minor"(bigint, integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."commission_earn_payout"(uuid) TO app_runtime;
