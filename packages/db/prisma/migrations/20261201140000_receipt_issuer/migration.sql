-- Local issuer templates for send and payout receipts.
-- The legal issuer is the party named on the published template.
-- It is not taken from the credit facility owner or from the user who prints.
-- A missing template does not substitute the platform company.

CREATE TABLE "app"."receipt_issuer_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "outlet_sub_agent_id" UUID NOT NULL,
  "receipt_type" TEXT NOT NULL,
  "issuer_sub_agent_id" UUID,
  "version_number" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "show_legal_name" BOOLEAN NOT NULL DEFAULT true,
  "show_trading_name" BOOLEAN NOT NULL DEFAULT false,
  "show_issuer_address" BOOLEAN NOT NULL DEFAULT false,
  "show_outlet_name" BOOLEAN NOT NULL DEFAULT false,
  "show_outlet_address" BOOLEAN NOT NULL DEFAULT false,
  "registration_codes" TEXT[] NOT NULL DEFAULT '{}',
  "notice" TEXT,
  "created_by" UUID NOT NULL,
  "published_by" UUID,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "receipt_issuer_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "receipt_issuer_versions_type"
    CHECK ("receipt_type" IN ('SEND', 'PAYOUT')),
  CONSTRAINT "receipt_issuer_versions_status"
    CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  CONSTRAINT "receipt_issuer_versions_notice"
    CHECK ("notice" IS NULL OR char_length("notice") <= 400)
);

CREATE UNIQUE INDEX "receipt_issuer_versions_outlet_type_number"
  ON "app"."receipt_issuer_versions" ("outlet_sub_agent_id", "receipt_type", "version_number");

CREATE UNIQUE INDEX "receipt_issuer_versions_one_published"
  ON "app"."receipt_issuer_versions" ("outlet_sub_agent_id", "receipt_type")
  WHERE "status" = 'PUBLISHED';

ALTER TABLE "app"."receipt_issuer_versions"
  ADD CONSTRAINT "receipt_issuer_versions_outlet_fkey"
    FOREIGN KEY ("outlet_sub_agent_id", "main_agent_id")
    REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "receipt_issuer_versions_issuer_fkey"
    FOREIGN KEY ("issuer_sub_agent_id")
    REFERENCES "app"."sub_agents" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "receipt_issuer_versions_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "receipt_issuer_versions_published_by_fkey"
    FOREIGN KEY ("published_by") REFERENCES "app"."app_users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."transfer_receipt_issues" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "remittance_id" UUID NOT NULL,
  "receipt_type" TEXT NOT NULL,
  "template_version_id" UUID NOT NULL,
  "outlet_sub_agent_id" UUID NOT NULL,
  "snapshot" JSONB NOT NULL,
  "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transfer_receipt_issues_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transfer_receipt_issues_type"
    CHECK ("receipt_type" IN ('SEND', 'PAYOUT'))
);

CREATE UNIQUE INDEX "transfer_receipt_issues_one"
  ON "app"."transfer_receipt_issues" ("remittance_id", "receipt_type");

ALTER TABLE "app"."transfer_receipt_issues"
  ADD CONSTRAINT "transfer_receipt_issues_remittance_fkey"
    FOREIGN KEY ("remittance_id", "main_agent_id")
    REFERENCES "app"."remittances" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_receipt_issues_template_fkey"
    FOREIGN KEY ("template_version_id")
    REFERENCES "app"."receipt_issuer_versions" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "transfer_receipt_issues_outlet_fkey"
    FOREIGN KEY ("outlet_sub_agent_id", "main_agent_id")
    REFERENCES "app"."sub_agents" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."receipt_address"(
  p_line1 text, p_line2 text, p_locality text, p_region text, p_postal text, p_country text
) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT nullif(btrim(array_to_string(ARRAY[
    nullif(btrim(COALESCE(p_line1, '')), ''),
    nullif(btrim(COALESCE(p_line2, '')), ''),
    nullif(btrim(COALESCE(p_locality, '')), ''),
    nullif(btrim(COALESCE(p_region, '')), ''),
    nullif(btrim(COALESCE(p_postal, '')), ''),
    nullif(btrim(COALESCE(p_country, '')), '')
  ], ', ')), '');
$$;

CREATE FUNCTION "app"."receipt_build_snapshot"(p_version uuid)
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
  SELECT * INTO issuer
  FROM app.agent_legal_cases
  WHERE main_agent_id = v.main_agent_id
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
  SELECT * INTO outlet FROM app.sub_agents WHERE id = v.outlet_sub_agent_id;
  SELECT * INTO outlet_case
  FROM app.agent_legal_cases
  WHERE sub_agent_id = v.outlet_sub_agent_id AND status = 'APPROVED';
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
    WHERE main_agent_id = v.main_agent_id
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

CREATE FUNCTION "app"."receipt_capture"(
  p_main uuid, p_remit uuid, p_type text, p_outlet uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  version_id uuid;
  snap jsonb;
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
  INSERT INTO app.transfer_receipt_issues (
    main_agent_id, remittance_id, receipt_type, template_version_id, outlet_sub_agent_id, snapshot
  ) VALUES (
    p_main, p_remit, p_type, version_id, p_outlet, snap
  );
  RETURN version_id;
END;
$fn$;

CREATE FUNCTION "app"."reject_receipt_issue_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "transfer_receipt_issues_frozen"
BEFORE UPDATE OR DELETE ON "app"."transfer_receipt_issues"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_receipt_issue_change"();

CREATE FUNCTION "app"."receipt_issuer_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.issuer_sub_agent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.sub_agents
    WHERE id = NEW.issuer_sub_agent_id AND main_agent_id = NEW.main_agent_id
  ) THEN
    RAISE EXCEPTION 'invalid_issuer' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = 'PUBLISHED' AND (
    NEW.published_by IS NULL OR NEW.published_by = NEW.created_by OR NEW.published_at IS NULL
  ) THEN
    RAISE EXCEPTION 'author_cannot_publish' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'DRAFT' THEN
    IF OLD.status = 'PUBLISHED'
       AND NEW.status = 'RETIRED'
       AND NEW.main_agent_id IS NOT DISTINCT FROM OLD.main_agent_id
       AND NEW.outlet_sub_agent_id IS NOT DISTINCT FROM OLD.outlet_sub_agent_id
       AND NEW.receipt_type IS NOT DISTINCT FROM OLD.receipt_type
       AND NEW.issuer_sub_agent_id IS NOT DISTINCT FROM OLD.issuer_sub_agent_id
       AND NEW.version_number IS NOT DISTINCT FROM OLD.version_number
       AND NEW.show_legal_name IS NOT DISTINCT FROM OLD.show_legal_name
       AND NEW.show_trading_name IS NOT DISTINCT FROM OLD.show_trading_name
       AND NEW.show_issuer_address IS NOT DISTINCT FROM OLD.show_issuer_address
       AND NEW.show_outlet_name IS NOT DISTINCT FROM OLD.show_outlet_name
       AND NEW.show_outlet_address IS NOT DISTINCT FROM OLD.show_outlet_address
       AND NEW.registration_codes IS NOT DISTINCT FROM OLD.registration_codes
       AND NEW.notice IS NOT DISTINCT FROM OLD.notice
       AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "receipt_issuer_versions_guard"
BEFORE INSERT OR UPDATE ON "app"."receipt_issuer_versions"
FOR EACH ROW
EXECUTE FUNCTION "app"."receipt_issuer_guard"();

CREATE FUNCTION "app"."receipt_issuer_published_ready"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
BEGIN
  IF NEW.status = 'PUBLISHED' THEN
    PERFORM app.receipt_build_snapshot(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "receipt_issuer_versions_ready"
AFTER INSERT OR UPDATE ON "app"."receipt_issuer_versions"
FOR EACH ROW
EXECUTE FUNCTION "app"."receipt_issuer_published_ready"();

CREATE FUNCTION "app"."receipt_require_platform_admin"(p_actor uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.platform_grants
    WHERE app_user_id = p_actor AND role = 'PLATFORM_ADMIN'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE FUNCTION "app"."receipt_issuer_outlets"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'mainAgentId', s.main_agent_id,
      'mainAgentName', m.name,
      'legalRelationship', s.legal_relationship
    ) ORDER BY m.name, s.name)
    FROM app.sub_agents s
    JOIN app.main_agents m ON m.id = s.main_agent_id
    WHERE s.deactivated_at IS NULL
  ), '[]'::jsonb);
END;
$fn$;

CREATE FUNCTION "app"."receipt_issuer_list"(p_actor uuid, p_outlet uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  IF NOT EXISTS (SELECT 1 FROM app.sub_agents WHERE id = p_outlet) THEN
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
    WHERE v.outlet_sub_agent_id = p_outlet
  ), '[]'::jsonb);
END;
$fn$;

CREATE FUNCTION "app"."receipt_issuer_draft"(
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
  SELECT main_agent_id INTO main_id FROM app.sub_agents WHERE id = p_outlet AND deactivated_at IS NULL;
  IF main_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT COALESCE(array_agg(code), '{}'::text[]) INTO codes
  FROM jsonb_array_elements_text(COALESCE(p_codes, '[]'::jsonb)) AS code;
  SELECT COALESCE(MAX(version_number), 0) + 1 INTO next_number
  FROM app.receipt_issuer_versions
  WHERE outlet_sub_agent_id = p_outlet AND receipt_type = p_type;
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

CREATE FUNCTION "app"."receipt_issuer_publish"(p_actor uuid, p_version uuid)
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
  WHERE outlet_sub_agent_id = v.outlet_sub_agent_id
    AND receipt_type = v.receipt_type
    AND status = 'PUBLISHED';
  UPDATE app.receipt_issuer_versions
  SET status = 'PUBLISHED', published_by = p_actor, published_at = clock_timestamp()
  WHERE id = p_version;
  RETURN app.receipt_issuer_list(p_actor, v.outlet_sub_agent_id);
END;
$fn$;

CREATE FUNCTION "app"."receipt_issuer_preview"(p_actor uuid, p_version uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  snap jsonb;
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  IF NOT EXISTS (SELECT 1 FROM app.receipt_issuer_versions WHERE id = p_version) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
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

CREATE FUNCTION "app"."receipt_issued"(p_actor uuid, p_remit uuid, p_type text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  snap jsonb;
  version_id uuid;
BEGIN
  IF p_type NOT IN ('SEND', 'PAYOUT') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.memberships m ON m.id = p.membership_id
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE p.remittance_id = p_remit
      AND p.side::text = p_type
      AND m.app_user_id = p_actor
      AND m.role = 'OPERATOR'
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT template_version_id, snapshot INTO version_id, snap
  FROM app.transfer_receipt_issues
  WHERE remittance_id = p_remit AND receipt_type = p_type;
  IF snap IS NULL THEN
    RAISE EXCEPTION 'issuer_setup_required' USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object(
    'templateVersionId', version_id,
    'receiptType', p_type,
    'lines', snap->'lines',
    'legalName', snap->>'legalName',
    'tradingName', snap->>'tradingName',
    'issuerAddress', snap->>'issuerAddress',
    'outletName', snap->>'outletName',
    'outletAddress', snap->>'outletAddress',
    'registrations', snap->'registrations',
    'notice', snap->>'notice'
  ));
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
BEGIN
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'feeMinor', fee_minor,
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

CREATE OR REPLACE FUNCTION "app"."transfer_commit"(p_actor uuid, p_remit uuid, p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  sender_id uuid;
  receiver_id uuid;
  creator uuid;
  remit_status text;
  reviewed timestamptz;
  main_id uuid;
  mem_id uuid;
  outlet_id uuid;
BEGIN
  SELECT sender_customer_id, receiver_customer_id, actor_user_id, status::text, reviewed_at, main_agent_id
    INTO sender_id, receiver_id, creator, remit_status, reviewed, main_id
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND OR creator IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF EXISTS (SELECT 1 FROM app.funding_holds WHERE remittance_id = p_remit) THEN
    RETURN app.finance_reserve(p_actor, p_remit, p_key);
  END IF;
  IF remit_status <> 'DRAFT' OR reviewed IS NULL THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  mem_id := app.transfer_serving_membership(p_actor, sender_id);
  SELECT sub_agent_id INTO outlet_id FROM app.memberships WHERE id = mem_id;
  IF NOT EXISTS (
    SELECT 1 FROM app.transfer_receipt_issues
    WHERE remittance_id = p_remit AND receipt_type = 'SEND'
  ) THEN
    PERFORM app.receipt_capture(main_id, p_remit, 'SEND', outlet_id);
  END IF;
  PERFORM set_config('remit.transfer_terms', 'on', true);
  UPDATE app.remittances r
  SET sender_given_name = s.given_name,
      sender_family_name = s.family_name,
      receiver_given_name = c.given_name,
      receiver_family_name = c.family_name,
      updated_at = clock_timestamp()
  FROM app.customers s, app.customers c
  WHERE r.id = p_remit
    AND s.id = sender_id
    AND c.id = receiver_id;
  RETURN app.finance_reserve(p_actor, p_remit, p_key);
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
  IF NOT EXISTS (
    SELECT 1 FROM app.transfer_receipt_issues
    WHERE remittance_id = p_remit AND receipt_type = 'PAYOUT'
  ) THEN
    PERFORM app.receipt_capture(main_id, p_remit, 'PAYOUT', branch_id);
  END IF;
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
  mem_id uuid;
  outlet_id uuid;
  ready boolean := false;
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
  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  SELECT sub_agent_id INTO outlet_id FROM app.memberships WHERE id = mem_id;
  ready := EXISTS (
    SELECT 1 FROM app.receipt_issuer_versions
    WHERE outlet_sub_agent_id = outlet_id
      AND receipt_type = 'PAYOUT'
      AND status = 'PUBLISHED'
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

REVOKE INSERT, UPDATE, DELETE ON "app"."receipt_issuer_versions" FROM app_runtime;
REVOKE INSERT, UPDATE, DELETE ON "app"."transfer_receipt_issues" FROM app_runtime;

REVOKE ALL ON FUNCTION "app"."receipt_address"(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_address"(text, text, text, text, text, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_build_snapshot"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_build_snapshot"(uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_capture"(uuid, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_capture"(uuid, uuid, text, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."reject_receipt_issue_change"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_published_ready"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."receipt_require_platform_admin"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_require_platform_admin"(uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_outlets"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issuer_outlets"(uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_list"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issuer_list"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_draft"(uuid, uuid, text, uuid, boolean, boolean, boolean, boolean, boolean, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issuer_draft"(uuid, uuid, text, uuid, boolean, boolean, boolean, boolean, boolean, jsonb, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_publish"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issuer_publish"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issuer_preview"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issuer_preview"(uuid, uuid) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."receipt_issued"(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."receipt_issued"(uuid, uuid, text) TO app_runtime;
