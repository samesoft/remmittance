-- A platform switch requires a payout code. The code is sent to the
-- receiver's current mobile. The desk records the payout only after that
-- code matches. The switch starts off, so a transfer id is still enough.

CREATE TABLE "app"."payout_desk_settings" (
  "id" BOOLEAN NOT NULL DEFAULT true,
  "otp_required" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "payout_desk_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payout_desk_settings_one_row" CHECK ("id")
);

INSERT INTO "app"."payout_desk_settings" ("id", "otp_required") VALUES (true, false);

CREATE TABLE "app"."payout_otp_challenges" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "remittance_id" UUID NOT NULL,
  "e164" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "consumed_at" TIMESTAMPTZ(6),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "payout_otp_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payout_otp_challenges_e164" CHECK ("e164" ~ '^\+[1-9][0-9]{1,14}$'),
  CONSTRAINT "payout_otp_challenges_hash" CHECK ("code_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "payout_otp_challenges_attempts" CHECK ("attempts" BETWEEN 0 AND 5)
);

CREATE INDEX "payout_otp_challenges_remittance"
  ON "app"."payout_otp_challenges" ("remittance_id", "created_at" DESC);

ALTER TABLE "app"."payout_otp_challenges"
  ADD CONSTRAINT "payout_otp_challenges_remittance_id_fkey"
  FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

REVOKE ALL ON TABLE "app"."payout_desk_settings" FROM PUBLIC;
REVOKE ALL ON TABLE "app"."payout_otp_challenges" FROM PUBLIC;

CREATE FUNCTION "app"."payout_otp_required"()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT otp_required FROM app.payout_desk_settings WHERE id
$$;

CREATE FUNCTION "app"."read_payout_otp_required"()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT app.payout_otp_required()
$$;

CREATE FUNCTION "app"."set_payout_otp_required"(p_actor uuid, p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_ADMIN'
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE app.payout_desk_settings
  SET otp_required = p_enabled, updated_at = clock_timestamp()
  WHERE id;
  RETURN p_enabled;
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
  recorded boolean := false;
BEGIN
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_payout_membership(p_actor, p_remit);
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'PAYOUT'
  ) THEN
    RAISE EXCEPTION 'payout_already_recorded' USING ERRCODE = '23514';
  END IF;
  IF remit_status <> 'PAYOUT_PENDING' THEN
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
  recorded := EXISTS (
    SELECT 1 FROM app.customer_documents
    WHERE customer_id = receiver_id
      AND main_agent_id = main_id
      AND bytes_received
  );
  SELECT jsonb_build_object(
    'id', id,
    'transferReference', transfer_reference,
    'status', status,
    'sourceAmountMinor', source_amount_minor,
    'receiverName', receiver_given_name || ' ' || receiver_family_name,
    'payoutReceiptReady', ready,
    'receiverDocumentRecorded', recorded,
    'payoutOtpRequired', app.payout_otp_required()
  ) INTO response
  FROM app.remittances WHERE id = p_remit;
  RETURN response;
END;
$fn$;

CREATE FUNCTION "app"."transfer_open_payout_otp"(
  p_actor uuid,
  p_remit uuid,
  p_e164 text,
  p_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  remit_status text;
  expires_at timestamptz;
BEGIN
  IF NOT app.payout_otp_required() THEN
    RAISE EXCEPTION 'payout_otp_off' USING ERRCODE = '22023';
  END IF;
  IF p_e164 IS NULL OR p_e164 !~ '^\+[1-9][0-9]{1,14}$'
     OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;
  SELECT main_agent_id, receiver_customer_id, status::text
    INTO main_id, receiver_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' OR receiver_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM app.transfer_payout_membership(p_actor, p_remit);
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'PAYOUT'
  ) THEN
    RAISE EXCEPTION 'payout_already_recorded' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.customer_mobile_assignments
    WHERE customer_id = receiver_id
      AND main_agent_id = main_id
      AND ended_at IS NULL
      AND is_active_contact
      AND e164 = p_e164
  ) THEN
    RAISE EXCEPTION 'customer_number_mismatch' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.payout_otp_challenges
    WHERE remittance_id = p_remit
      AND consumed_at IS NULL
      AND created_at > clock_timestamp() - interval '30 seconds'
  ) THEN
    RAISE EXCEPTION 'payout_otp_wait' USING ERRCODE = '23514';
  END IF;
  UPDATE app.payout_otp_challenges
  SET consumed_at = clock_timestamp()
  WHERE remittance_id = p_remit AND consumed_at IS NULL;
  expires_at := clock_timestamp() + interval '5 minutes';
  INSERT INTO app.payout_otp_challenges (remittance_id, e164, code_hash, expires_at)
  VALUES (p_remit, p_e164, p_hash, expires_at);
  RETURN jsonb_build_object(
    'expiresAt', to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$fn$;

CREATE FUNCTION "app"."transfer_void_payout_otp"(p_actor uuid, p_remit uuid, p_hash text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM app.transfer_payout_membership(p_actor, p_remit);
  UPDATE app.payout_otp_challenges
  SET consumed_at = clock_timestamp()
  WHERE remittance_id = p_remit
    AND code_hash = p_hash
    AND consumed_at IS NULL;
END;
$fn$;

CREATE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid, p_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  remit_status text;
  mem_id uuid;
  branch_id uuid;
  challenge_id uuid;
  challenge_hash text;
  challenge_attempts integer;
  challenge_expires timestamptz;
BEGIN
  SELECT main_agent_id, status::text
    INTO main_id, remit_status
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR remit_status <> 'PAYOUT_PENDING' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF (app.transfer_release_state(p_remit)->>'allowed') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  mem_id := app.transfer_payout_membership(p_actor, p_remit);
  IF EXISTS (
    SELECT 1 FROM app.remittance_agent_participations
    WHERE remittance_id = p_remit AND side = 'PAYOUT'
  ) THEN
    RAISE EXCEPTION 'payout_already_recorded' USING ERRCODE = '23514';
  END IF;
  IF app.payout_otp_required() THEN
    SELECT id, code_hash, attempts, expires_at
      INTO challenge_id, challenge_hash, challenge_attempts, challenge_expires
    FROM app.payout_otp_challenges
    WHERE remittance_id = p_remit AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    IF challenge_id IS NULL OR challenge_expires <= clock_timestamp() OR challenge_attempts >= 5 THEN
      UPDATE app.payout_otp_challenges
      SET consumed_at = clock_timestamp()
      WHERE id = challenge_id AND consumed_at IS NULL;
      RAISE EXCEPTION 'payout_otp_required' USING ERRCODE = '23514';
    END IF;
    IF p_hash IS NULL OR p_hash IS DISTINCT FROM challenge_hash THEN
      UPDATE app.payout_otp_challenges
      SET attempts = attempts + 1,
          consumed_at = CASE WHEN attempts + 1 >= 5 THEN clock_timestamp() ELSE NULL END
      WHERE id = challenge_id;
      RAISE EXCEPTION 'payout_otp_invalid' USING ERRCODE = '23514';
    END IF;
    UPDATE app.payout_otp_challenges
    SET consumed_at = clock_timestamp()
    WHERE id = challenge_id AND consumed_at IS NULL;
  END IF;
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
  );
  PERFORM app.transfer_confirm_payout(p_remit);
  RETURN jsonb_build_object('id', p_remit, 'status', 'PAID', 'side', 'PAYOUT');
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  RETURN app.transfer_perform_payout(p_actor, p_remit, NULL::text);
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."payout_otp_required"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."read_payout_otp_required"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."set_payout_otp_required"(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."transfer_open_payout_otp"(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."transfer_void_payout_otp"(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."transfer_perform_payout"(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."payout_otp_required"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."read_payout_otp_required"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."set_payout_otp_required"(uuid, boolean) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."transfer_open_payout_otp"(uuid, uuid, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."transfer_void_payout_otp"(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."transfer_perform_payout"(uuid, uuid, text) TO app_runtime;

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_ADMIN', '/platform/settings/payout-otp')
ON CONFLICT DO NOTHING;
