-- One published default per receipt type covers every agent.
-- An outlet's own published issuer still replaces that default.
-- The default does not name the platform company. Each receipt uses that agent's approved legal entity.

ALTER TABLE "app"."receipt_issuer_versions"
  ALTER COLUMN "main_agent_id" DROP NOT NULL,
  ALTER COLUMN "outlet_sub_agent_id" DROP NOT NULL;

ALTER TABLE "app"."receipt_issuer_versions"
  ADD CONSTRAINT "receipt_issuer_versions_scope"
    CHECK (
      (
        "main_agent_id" IS NULL
        AND "outlet_sub_agent_id" IS NULL
        AND "issuer_sub_agent_id" IS NULL
      )
      OR ("main_agent_id" IS NOT NULL AND "outlet_sub_agent_id" IS NOT NULL)
    );

CREATE UNIQUE INDEX "receipt_issuer_versions_default_type_number"
  ON "app"."receipt_issuer_versions" ("receipt_type", "version_number")
  WHERE "outlet_sub_agent_id" IS NULL;

CREATE UNIQUE INDEX "receipt_issuer_versions_one_published_default"
  ON "app"."receipt_issuer_versions" ("receipt_type")
  WHERE "outlet_sub_agent_id" IS NULL AND "status" = 'PUBLISHED';

CREATE FUNCTION "app"."receipt_build_snapshot"(p_version uuid, p_serving uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v app.receipt_issuer_versions%ROWTYPE;
  issuer app.agent_legal_cases%ROWTYPE;
  outlet_case app.agent_legal_cases%ROWTYPE;
  outlet app.sub_agents%ROWTYPE;
  serving uuid;
  main_id uuid;
  display jsonb := '{}'::jsonb;
  lines jsonb := '[]'::jsonb;
  regs jsonb := '[]'::jsonb;
  outlet_name text;
  outlet_address text;
  issuer_address text;
  reg_code text;
  reg_identifier text;
BEGIN
  SELECT * INTO v FROM app.receipt_issuer_versions WHERE id = p_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  serving := COALESCE(p_serving, v.outlet_sub_agent_id);
  IF serving IS NULL THEN
    RAISE EXCEPTION 'issuer_setup_required' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO outlet FROM app.sub_agents WHERE id = serving;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  main_id := COALESCE(v.main_agent_id, outlet.main_agent_id);
  SELECT * INTO issuer
  FROM app.agent_legal_cases
  WHERE main_agent_id = main_id
    AND sub_agent_id IS NOT DISTINCT FROM v.issuer_sub_agent_id
    AND status = 'APPROVED';
  IF NOT FOUND
     OR issuer.approved_legal_name IS NULL
     OR btrim(issuer.approved_legal_name) = ''
     OR (
       v.issuer_sub_agent_id IS NOT NULL
       AND issuer.approved_legal_relationship IS DISTINCT FROM 'SEPARATELY_REGISTERED_SUB_AGENT'
     ) THEN
    RAISE EXCEPTION 'issuer_not_approved' USING ERRCODE = '23514';
  END IF;
  IF v.show_legal_name THEN
    display := display || jsonb_build_object('legalName', issuer.approved_legal_name);
    lines := lines || jsonb_build_array(issuer.approved_legal_name);
  END IF;
  IF v.show_trading_name
     AND issuer.approved_trading_name IS NOT NULL
     AND btrim(issuer.approved_trading_name) <> '' THEN
    display := display || jsonb_build_object('tradingName', issuer.approved_trading_name);
    lines := lines || jsonb_build_array(issuer.approved_trading_name);
  END IF;
  IF v.show_issuer_address THEN
    issuer_address := app.receipt_address(
      issuer.approved_address_line1, issuer.approved_address_line2, issuer.approved_locality,
      issuer.approved_region, issuer.approved_postal_code, issuer.approved_country_code
    );
    IF issuer_address IS NOT NULL THEN
      display := display || jsonb_build_object('issuerAddress', issuer_address);
      lines := lines || jsonb_build_array(issuer_address);
    END IF;
  END IF;
  SELECT * INTO outlet_case
  FROM app.agent_legal_cases
  WHERE sub_agent_id = serving AND status = 'APPROVED';
  IF v.show_outlet_name THEN
    outlet_name := COALESCE(NULLIF(btrim(outlet_case.approved_outlet_name), ''), outlet.name);
    display := display || jsonb_build_object('outletName', outlet_name);
    lines := lines || jsonb_build_array(outlet_name);
  END IF;
  IF v.show_outlet_address THEN
    IF outlet_case.id IS NOT NULL AND outlet_case.approved_address_line1 IS NOT NULL THEN
      outlet_address := app.receipt_address(
        outlet_case.approved_address_line1, outlet_case.approved_address_line2, outlet_case.approved_locality,
        outlet_case.approved_region, outlet_case.approved_postal_code, outlet_case.approved_country_code
      );
    ELSE
      outlet_address := app.receipt_address(
        outlet.address_line1, outlet.address_line2, outlet.locality,
        outlet.region, outlet.postal_code, outlet.country_code
      );
    END IF;
    IF outlet_address IS NOT NULL THEN
      display := display || jsonb_build_object('outletAddress', outlet_address);
      lines := lines || jsonb_build_array(outlet_address);
    END IF;
  END IF;
  FOR reg_code, reg_identifier IN
    SELECT registration_type, identifier
    FROM app.organization_registrations
    WHERE main_agent_id = main_id
      AND sub_agent_id IS NOT DISTINCT FROM v.issuer_sub_agent_id
      AND lifecycle = 'APPROVED'
      AND verification_status = 'VERIFIED'
      AND registration_type = ANY(v.registration_codes)
    ORDER BY registration_type
  LOOP
    regs := regs || jsonb_build_array(jsonb_build_object('code', reg_code, 'identifier', reg_identifier));
    lines := lines || jsonb_build_array(reg_code || ' ' || reg_identifier);
  END LOOP;
  IF regs <> '[]'::jsonb THEN
    display := display || jsonb_build_object('registrations', regs);
  END IF;
  IF v.notice IS NOT NULL AND btrim(v.notice) <> '' THEN
    display := display || jsonb_build_object('notice', v.notice);
    lines := lines || jsonb_build_array(v.notice);
  END IF;
  lines := lines || jsonb_build_array(v.id::text);
  display := display || jsonb_build_object('lines', lines);
  RETURN display;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."receipt_build_snapshot"(p_version uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  RETURN app.receipt_build_snapshot(p_version, NULL::uuid);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_published_ready"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
BEGIN
  IF NEW.status = 'PUBLISHED' AND NEW.outlet_sub_agent_id IS NOT NULL THEN
    PERFORM app.receipt_build_snapshot(NEW.id);
  END IF;
  RETURN NEW;
END;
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
    SELECT id INTO version_id
    FROM app.receipt_issuer_versions
    WHERE outlet_sub_agent_id IS NULL
      AND receipt_type = p_type
      AND status = 'PUBLISHED'
    ORDER BY version_number DESC
    LIMIT 1;
  END IF;
  IF version_id IS NULL THEN
    RAISE EXCEPTION 'issuer_setup_required' USING ERRCODE = '23514';
  END IF;
  snap := app.receipt_build_snapshot(version_id, p_outlet);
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

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_list"(p_actor uuid, p_outlet uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  IF p_outlet IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.sub_agents WHERE id = p_outlet) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', v.id,
      'outletSubAgentId', v.outlet_sub_agent_id,
      'receiptType', v.receipt_type,
      'issuerSubAgentId', v.issuer_sub_agent_id,
      'versionNumber', v.version_number,
      'status', v.status,
      'showLegalName', v.show_legal_name,
      'showTradingName', v.show_trading_name,
      'showIssuerAddress', v.show_issuer_address,
      'showOutletName', v.show_outlet_name,
      'showOutletAddress', v.show_outlet_address,
      'registrationCodes', to_jsonb(v.registration_codes),
      'notice', v.notice,
      'createdBy', v.created_by,
      'publishedBy', v.published_by
    ) ORDER BY v.receipt_type, v.version_number)
    FROM app.receipt_issuer_versions v
    WHERE v.outlet_sub_agent_id IS NOT DISTINCT FROM p_outlet
  ), '[]'::jsonb);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_draft"(
  p_actor uuid,
  p_outlet uuid,
  p_type text,
  p_issuer uuid,
  p_show_legal boolean,
  p_show_trading boolean,
  p_show_issuer_address boolean,
  p_show_outlet_name boolean,
  p_show_outlet_address boolean,
  p_codes jsonb,
  p_notice text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  next_number integer;
  new_id uuid;
  codes text[];
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  IF p_type NOT IN ('SEND', 'PAYOUT') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = 'P0001';
  END IF;
  IF p_outlet IS NULL AND p_issuer IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_issuer' USING ERRCODE = 'P0001';
  END IF;
  IF p_outlet IS NOT NULL THEN
    SELECT main_agent_id INTO main_id FROM app.sub_agents WHERE id = p_outlet AND deactivated_at IS NULL;
    IF main_id IS NULL THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
    END IF;
  END IF;
  SELECT COALESCE(array_agg(code), '{}'::text[]) INTO codes
  FROM jsonb_array_elements_text(COALESCE(p_codes, '[]'::jsonb)) AS code;
  SELECT COALESCE(MAX(version_number), 0) + 1 INTO next_number
  FROM app.receipt_issuer_versions
  WHERE outlet_sub_agent_id IS NOT DISTINCT FROM p_outlet AND receipt_type = p_type;
  INSERT INTO app.receipt_issuer_versions (
    main_agent_id, outlet_sub_agent_id, receipt_type, issuer_sub_agent_id, version_number, status,
    show_legal_name, show_trading_name, show_issuer_address, show_outlet_name, show_outlet_address,
    registration_codes, notice, created_by
  ) VALUES (
    main_id, p_outlet, p_type, p_issuer, next_number, 'DRAFT',
    p_show_legal, p_show_trading, p_show_issuer_address, p_show_outlet_name, p_show_outlet_address,
    codes, NULLIF(btrim(COALESCE(p_notice, '')), ''), p_actor
  ) RETURNING id INTO new_id;
  RETURN app.receipt_issuer_list(p_actor, p_outlet);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_publish"(p_actor uuid, p_version uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v app.receipt_issuer_versions%ROWTYPE;
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  SELECT * INTO v FROM app.receipt_issuer_versions WHERE id = p_version FOR UPDATE;
  IF NOT FOUND OR v.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF v.created_by = p_actor THEN
    RAISE EXCEPTION 'author_cannot_publish' USING ERRCODE = '23514';
  END IF;
  UPDATE app.receipt_issuer_versions
  SET status = 'RETIRED'
  WHERE outlet_sub_agent_id IS NOT DISTINCT FROM v.outlet_sub_agent_id
    AND receipt_type = v.receipt_type
    AND status = 'PUBLISHED';
  UPDATE app.receipt_issuer_versions
  SET status = 'PUBLISHED', published_by = p_actor, published_at = clock_timestamp()
  WHERE id = p_version;
  RETURN app.receipt_issuer_list(p_actor, v.outlet_sub_agent_id);
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_preview"(p_actor uuid, p_version uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  snap jsonb;
  outlet uuid;
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  SELECT outlet_sub_agent_id INTO outlet FROM app.receipt_issuer_versions WHERE id = p_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF outlet IS NULL THEN
    RETURN jsonb_build_object(
      'outcome', 'default',
      'display', jsonb_build_object('lines', jsonb_build_array(
        'Each agent uses its own approved legal name.',
        'The serving outlet is printed when that field is selected.'
      ))
    );
  END IF;
  BEGIN
    snap := app.receipt_build_snapshot(p_version);
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE '%issuer_not_approved%' THEN
        RETURN jsonb_build_object('outcome', 'issuer_not_approved');
      END IF;
      RAISE;
  END;
  RETURN jsonb_build_object('outcome', 'ready', 'display', snap);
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
  ready := outlet_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id IS NULL
        AND receipt_type = 'SEND'
        AND status = 'PUBLISHED'
    )
    OR EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id = outlet_id
        AND receipt_type = 'SEND'
        AND status = 'PUBLISHED'
    )
  );
  RETURN response || jsonb_build_object('sendReceiptReady', ready);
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
  main_id uuid;
  receiver_id uuid;
  remit_status text;
  response jsonb;
  mem_id uuid;
  outlet_id uuid;
  ready boolean := false;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = receiver_id
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = receiver_id)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT sub_agent_id INTO outlet_id FROM app.memberships WHERE id = mem_id;
  ready := outlet_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id IS NULL
        AND receipt_type = 'PAYOUT'
        AND status = 'PUBLISHED'
    )
    OR EXISTS (
      SELECT 1 FROM app.receipt_issuer_versions
      WHERE outlet_sub_agent_id = outlet_id
        AND receipt_type = 'PAYOUT'
        AND status = 'PUBLISHED'
    )
  );
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'payoutReceiptReady', ready
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."receipt_build_snapshot"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_build_snapshot"(uuid, uuid) TO app_runtime;
