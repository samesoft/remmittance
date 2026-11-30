-- Transfer lifecycle around the funding commands. A later diff must not drop the
-- terms trigger, the outbox uniqueness, or these functions. Capture accepts a submitted
-- transfer so a confirmed payout can capture the open hold once.

ALTER TABLE "app"."remittances"
  ADD COLUMN "sender_given_name" TEXT,
  ADD COLUMN "sender_family_name" TEXT,
  ADD COLUMN "receiver_given_name" TEXT,
  ADD COLUMN "receiver_family_name" TEXT,
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN "provider_idempotency_key" TEXT,
  ADD COLUMN "provider_resolution" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN "actor_user_id" UUID;

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_provider_resolution"
    CHECK ("provider_resolution" IN ('NONE', 'SUBMITTED', 'UNKNOWN', 'CONFIRMED', 'FAILED')),
  ADD CONSTRAINT "remittances_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "app"."app_users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "remittances_provider_idempotency_key_key"
  ON "app"."remittances" ("provider_idempotency_key");

ALTER TABLE "app"."outbox_events"
  ADD COLUMN "remittance_id" UUID;

ALTER TABLE "app"."outbox_events"
  ADD CONSTRAINT "outbox_events_remittance_id_fkey"
    FOREIGN KEY ("remittance_id", "main_agent_id")
    REFERENCES "app"."remittances" ("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "outbox_one_payout_submit"
  ON "app"."outbox_events" ("remittance_id")
  WHERE "event_type" = 'payout.submit';

CREATE FUNCTION "app"."reject_transfer_term_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.source_amount_minor IS DISTINCT FROM OLD.source_amount_minor
     OR NEW.fee_minor IS DISTINCT FROM OLD.fee_minor
     OR NEW.total_debit_minor IS DISTINCT FROM OLD.total_debit_minor
     OR NEW.sender_customer_id IS DISTINCT FROM OLD.sender_customer_id
     OR NEW.receiver_customer_id IS DISTINCT FROM OLD.receiver_customer_id
     OR NEW.sender_given_name IS DISTINCT FROM OLD.sender_given_name
     OR NEW.sender_family_name IS DISTINCT FROM OLD.sender_family_name
     OR NEW.receiver_given_name IS DISTINCT FROM OLD.receiver_given_name
     OR NEW.receiver_family_name IS DISTINCT FROM OLD.receiver_family_name
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code THEN
    IF current_setting('remit.transfer_terms', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "remittances_terms_frozen"
BEFORE UPDATE ON "app"."remittances"
FOR EACH ROW
EXECUTE FUNCTION "app"."reject_transfer_term_change"();

CREATE OR REPLACE FUNCTION "app"."finance_capture"(
  p_actor uuid,
  p_remit uuid,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  hold app.funding_holds;
  operator_user uuid;
  currency char(3);
  hash text;
  replay jsonb;
  prepaid bigint;
  drawn bigint;
  approved bigint;
  prepaid_used bigint;
  credit_used bigint;
  entry_id uuid;
  entry_kind text;
  response jsonb;
  remit_status text;
  hold_id uuid;
BEGIN
  hold := app.finance_load_hold(p_remit);
  SELECT app_user_id INTO operator_user FROM app.memberships WHERE id = hold.membership_id;
  IF operator_user IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM app.finance_lock_scope(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  PERFORM 1 FROM app.remittances WHERE id = p_remit FOR UPDATE;
  PERFORM 1 FROM app.funding_holds WHERE id = hold.id FOR UPDATE;
  PERFORM app.finance_assert_active(hold.main_agent_id, hold.sub_agent_id, hold.membership_id);
  hold_id := hold.id;
  SELECT * INTO hold FROM app.funding_holds WHERE id = hold_id;
  SELECT status::text INTO remit_status FROM app.remittances WHERE id = p_remit;
  currency := hold.currency_code;
  hash := md5(concat_ws(
    '|', 'capture', p_actor::text, hold.main_agent_id::text, p_remit::text, hold.amount_minor::text
  ));
  replay := app.finance_begin(hold.main_agent_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  IF hold.status <> 'OPEN' OR remit_status NOT IN ('DRAFT', 'PAYOUT_PENDING') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  prepaid := app.finance_book(hold.main_agent_id, currency, 'PREPAID');
  drawn := app.finance_book(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE');
  SELECT approved_credit_minor INTO approved
  FROM app.funding_facilities
  WHERE main_agent_id = hold.main_agent_id AND currency_code = currency;
  IF NOT FOUND THEN
    approved := 0;
  END IF;
  prepaid_used := LEAST(prepaid, hold.amount_minor);
  credit_used := hold.amount_minor - prepaid_used;
  IF credit_used > approved - drawn THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  entry_kind := CASE WHEN prepaid_used > 0 THEN 'TRANSFER_DEBIT' ELSE 'CREDIT_DRAW' END;
  entry_id := gen_random_uuid();
  INSERT INTO app.journal_entries (
    id, main_agent_id, currency_code, kind, remittance_id, posted_at
  ) VALUES (
    entry_id, hold.main_agent_id, currency, entry_kind::app.journal_entry_kind, p_remit, clock_timestamp()
  );
  IF prepaid_used > 0 THEN
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CLEARING'), prepaid_used, 0
    );
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'PREPAID'), 0, prepaid_used
    );
  END IF;
  IF credit_used > 0 THEN
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CREDIT_RECEIVABLE'), credit_used, 0
    );
    PERFORM app.finance_line(
      entry_id, hold.main_agent_id,
      app.finance_account(hold.main_agent_id, currency, 'CLEARING'), 0, credit_used
    );
  END IF;
  UPDATE app.funding_holds SET status = 'CAPTURED' WHERE id = hold.id;
  UPDATE app.remittances SET status = 'FUNDED', updated_at = clock_timestamp() WHERE id = p_remit;
  response := jsonb_strip_nulls(
    app.finance_snapshot(hold.main_agent_id, hold.sub_agent_id, hold.membership_id)
    || jsonb_build_object('holdId', hold.id, 'journalEntryId', entry_id, 'replayed', false)
  );
  RETURN app.finance_finish(
    hold.main_agent_id, p_actor, p_key, hash, 'capture_funding', 'journal_entry', entry_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."transfer_serving_membership"(p_actor uuid, p_customer uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  mem_id uuid;
BEGIN
  SELECT main_agent_id INTO main_id FROM app.customers WHERE id = p_customer;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT m.id INTO mem_id
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  JOIN app.main_agents t ON t.id = m.main_agent_id
  JOIN app.sub_agents s ON s.id = m.sub_agent_id
  WHERE m.app_user_id = p_actor
    AND m.main_agent_id = main_id
    AND m.role = 'OPERATOR'
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL
    AND t.deactivated_at IS NULL
    AND s.deactivated_at IS NULL
  LIMIT 1;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = p_customer
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = p_customer)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = p_customer)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
END;
$fn$;

CREATE FUNCTION "app"."transfer_draft"(
  p_actor uuid,
  p_sender uuid,
  p_receiver uuid,
  p_source bigint,
  p_fee bigint,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_main uuid;
  currency char(3);
  hash text;
  replay jsonb;
  remit_id uuid;
  reference text;
  sender_given text;
  sender_family text;
  receiver_given text;
  receiver_family text;
  response jsonb;
BEGIN
  PERFORM app.transfer_serving_membership(p_actor, p_sender);
  SELECT main_agent_id, given_name, family_name
    INTO main_id, sender_given, sender_family
  FROM app.customers WHERE id = p_sender;
  SELECT main_agent_id, given_name, family_name
    INTO receiver_main, receiver_given, receiver_family
  FROM app.customers WHERE id = p_receiver;
  IF receiver_main IS DISTINCT FROM main_id THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_source IS NULL OR p_source <= 0 OR p_fee IS NULL OR p_fee < 0 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  currency := app.finance_enabled_currency(NULL);
  hash := md5(concat_ws(
    '|', 'draft', p_actor::text, p_sender::text, p_receiver::text,
    p_source::text, p_fee::text, btrim(currency)
  ));
  replay := app.finance_begin(main_id, p_key, hash);
  IF replay IS NOT NULL THEN
    RETURN replay || jsonb_build_object('replayed', true);
  END IF;
  reference := 'TRF-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  INSERT INTO app.remittances (
    main_agent_id, transfer_reference, sender_customer_id, receiver_customer_id,
    source_amount_minor, fee_minor, total_debit_minor, currency_code, status,
    sender_given_name, sender_family_name, receiver_given_name, receiver_family_name,
    provider_resolution, actor_user_id
  ) VALUES (
    main_id, reference, p_sender, p_receiver,
    p_source, p_fee, p_source + p_fee, currency, 'DRAFT',
    sender_given, sender_family, receiver_given, receiver_family,
    'NONE', p_actor
  ) RETURNING id INTO remit_id;
  response := jsonb_build_object(
    'id', remit_id,
    'transferReference', reference,
    'status', 'DRAFT',
    'replayed', false
  );
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_draft', 'remittance', remit_id, response
  );
END;
$fn$;

CREATE FUNCTION "app"."transfer_read_draft"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  response jsonb;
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
  RETURN response;
END;
$fn$;

CREATE FUNCTION "app"."transfer_review"(p_actor uuid, p_remit uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  sender_id uuid;
  remit_status text;
  creator uuid;
BEGIN
  SELECT sender_customer_id, status::text, actor_user_id
    INTO sender_id, remit_status, creator
  FROM app.remittances WHERE id = p_remit FOR UPDATE;
  IF NOT FOUND OR creator IS DISTINCT FROM p_actor OR remit_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  PERFORM app.transfer_serving_membership(p_actor, sender_id);
  IF EXISTS (SELECT 1 FROM app.funding_holds WHERE remittance_id = p_remit) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  UPDATE app.remittances
  SET reviewed_at = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = p_remit;
  RETURN jsonb_build_object('id', p_remit, 'status', 'DRAFT', 'reviewed', true);
END;
$fn$;

CREATE FUNCTION "app"."transfer_commit"(p_actor uuid, p_remit uuid, p_key text)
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
BEGIN
  SELECT sender_customer_id, receiver_customer_id, actor_user_id, status::text, reviewed_at
    INTO sender_id, receiver_id, creator, remit_status, reviewed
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
  PERFORM app.transfer_serving_membership(p_actor, sender_id);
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

CREATE FUNCTION "app"."transfer_cancel"(p_actor uuid, p_remit uuid, p_key text)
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
  IF remit_status <> 'DRAFT'
     OR EXISTS (
       SELECT 1 FROM app.outbox_events
       WHERE remittance_id = p_remit AND event_type = 'payout.submit'
     ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM app.funding_holds WHERE remittance_id = p_remit) THEN
    RETURN app.finance_release(p_actor, p_remit, p_key);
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
  response := jsonb_build_object('id', p_remit, 'status', 'CANCELLED', 'replayed', false);
  RETURN app.finance_finish(
    main_id, p_actor, p_key, hash, 'transfer_cancel', 'remittance', p_remit, response
  );
END;
$fn$;

CREATE FUNCTION "app"."transfer_submit"(p_actor uuid, p_remit uuid, p_key text)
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

CREATE FUNCTION "app"."transfer_claim_submission"(p_actor uuid, p_remit uuid)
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

CREATE FUNCTION "app"."transfer_mark_failed"(p_remit uuid)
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
  END IF;
END;
$fn$;

CREATE FUNCTION "app"."transfer_record_attempt"(
  p_actor uuid,
  p_remit uuid,
  p_outcome text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  creator uuid;
  remit_status text;
  resolution text;
BEGIN
  SELECT actor_user_id, status::text, provider_resolution
    INTO creator, remit_status, resolution
  FROM app.remittances WHERE id = p_remit;
  IF NOT FOUND OR creator IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF p_outcome = 'accepted' THEN
    RETURN jsonb_build_object('id', p_remit, 'status', remit_status, 'providerResolution', resolution);
  END IF;
  IF p_outcome = 'unknown' AND remit_status = 'PAYOUT_PENDING' AND resolution <> 'CONFIRMED' THEN
    UPDATE app.remittances
    SET provider_resolution = 'UNKNOWN', updated_at = clock_timestamp()
    WHERE id = p_remit;
    RETURN jsonb_build_object('id', p_remit, 'status', 'PAYOUT_PENDING', 'providerResolution', 'UNKNOWN');
  END IF;
  IF p_outcome = 'rejected' THEN
    PERFORM app.transfer_mark_failed(p_remit);
    RETURN jsonb_build_object('id', p_remit, 'status', 'FAILED', 'providerResolution', 'FAILED');
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
END;
$fn$;

CREATE FUNCTION "app"."transfer_perform_payout"(p_actor uuid, p_remit uuid)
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

CREATE FUNCTION "app"."transfer_preview_payout"(p_actor uuid, p_remit uuid)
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

CREATE FUNCTION "app"."transfer_confirm_payout"(p_remit uuid)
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
END;
$fn$;

CREATE FUNCTION "app"."transfer_apply_callback"(
  p_key text,
  p_event text,
  p_outcome text,
  p_amount bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  remit_id uuid;
  main_id uuid;
  amount bigint;
  remit_status text;
  resolution text;
BEGIN
  IF p_event IS NULL OR length(btrim(p_event)) = 0 OR length(p_event) > 200
     OR p_outcome NOT IN ('succeeded', 'failed', 'unknown') THEN
    RETURN jsonb_build_object('applied', false);
  END IF;
  SELECT id, main_agent_id, total_debit_minor, status::text, provider_resolution
    INTO remit_id, main_id, amount, remit_status, resolution
  FROM app.remittances
  WHERE provider_idempotency_key = p_key;
  IF NOT FOUND OR p_amount IS DISTINCT FROM amount THEN
    RETURN jsonb_build_object('applied', false);
  END IF;
  BEGIN
    INSERT INTO app.provider_events (
      main_agent_id, remittance_id, provider, provider_event_id, payload, received_at
    ) VALUES (
      main_id, remit_id, 'FAKE_PAYOUT', p_event,
      jsonb_build_object('outcome', p_outcome),
      clock_timestamp()
    );
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object('applied', false, 'duplicate', true);
  END;
  IF p_outcome = 'unknown' AND remit_status = 'PAYOUT_PENDING' AND resolution <> 'CONFIRMED' THEN
    UPDATE app.remittances
    SET provider_resolution = 'UNKNOWN', updated_at = clock_timestamp()
    WHERE id = remit_id;
    RETURN jsonb_build_object('applied', true, 'providerResolution', 'UNKNOWN');
  END IF;
  IF p_outcome = 'failed' THEN
    PERFORM app.transfer_mark_failed(remit_id);
    RETURN jsonb_build_object('applied', true, 'status', 'FAILED');
  END IF;
  IF p_outcome = 'succeeded' THEN
    PERFORM app.transfer_confirm_payout(remit_id);
    RETURN jsonb_build_object('applied', true, 'status', 'PAID');
  END IF;
  RETURN jsonb_build_object('applied', false);
END;
$fn$;

CREATE FUNCTION "app"."transfer_reconciliation"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  platform boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_FINANCE'
      AND u.disabled_at IS NULL
  ) INTO platform;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', r.id,
      'transferReference', r.transfer_reference,
      'status', r.status,
      'providerResolution', r.provider_resolution,
      'amountMinor', r.total_debit_minor,
      'currency', btrim(r.currency_code)
    ) ORDER BY r.created_at)
    FROM app.remittances r
    WHERE r.status = 'PAYOUT_PENDING'
      AND r.provider_resolution IN ('SUBMITTED', 'UNKNOWN')
      AND (
        platform
        OR EXISTS (
          SELECT 1
          FROM app.remittance_agent_participations p
          JOIN app.memberships m ON m.id = p.membership_id
          WHERE p.remittance_id = r.id
            AND p.side = 'SEND'
            AND m.app_user_id = p_actor
        )
      )
  ), '[]'::jsonb);
END;
$fn$;

REVOKE ALL ON FUNCTION app.reject_transfer_term_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_serving_membership(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_draft(uuid, uuid, uuid, bigint, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_read_draft(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_review(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_commit(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_cancel(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_submit(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_claim_submission(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_mark_failed(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_record_attempt(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_perform_payout(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_preview_payout(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_confirm_payout(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_apply_callback(text, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_reconciliation(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.transfer_draft(uuid, uuid, uuid, bigint, bigint, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_read_draft(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_review(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_commit(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_cancel(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_submit(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_claim_submission(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_record_attempt(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_perform_payout(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_preview_payout(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_apply_callback(text, text, text, bigint) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.transfer_reconciliation(uuid) TO app_runtime;
