-- Staging controls. Reconciliation reports breaks and does not post money.
-- A manual adjustment stays proposed until a different platform-finance user accepts it.
-- A later prisma diff must not drop this table, these checks, or these functions.

CREATE TABLE "app"."financial_adjustments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "main_agent_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount_minor" BIGINT,
  "currency_code" CHAR(3),
  "remittance_id" UUID,
  "reference" TEXT,
  "status" TEXT NOT NULL,
  "proposed_by" UUID NOT NULL,
  "decided_by" UUID,
  "idempotency_key" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_at" TIMESTAMPTZ(6),
  CONSTRAINT "financial_adjustments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "financial_adjustments_kind"
    CHECK ("kind" IN ('PREPAID_TOPUP', 'CREDIT_REPAYMENT', 'REVERSAL')),
  CONSTRAINT "financial_adjustments_status"
    CHECK ("status" IN ('PROPOSED', 'POSTED', 'REJECTED')),
  CONSTRAINT "financial_adjustments_decider"
    CHECK ("decided_by" IS NULL OR "status" = 'REJECTED' OR "decided_by" <> "proposed_by"),
  CONSTRAINT "financial_adjustments_decided"
    CHECK ("status" = 'PROPOSED' OR "decided_by" IS NOT NULL),
  CONSTRAINT "financial_adjustments_shape"
    CHECK (
      ("kind" = 'PREPAID_TOPUP' AND "amount_minor" > 0 AND "remittance_id" IS NULL AND "reference" IS NULL)
      OR ("kind" = 'CREDIT_REPAYMENT' AND "amount_minor" > 0 AND "remittance_id" IS NOT NULL AND "reference" IS NOT NULL)
      OR ("kind" = 'REVERSAL' AND "amount_minor" IS NULL AND "remittance_id" IS NOT NULL AND "reference" IS NULL)
    )
);

CREATE UNIQUE INDEX "financial_adjustments_idempotency"
  ON "app"."financial_adjustments" ("main_agent_id", "idempotency_key");

ALTER TABLE "app"."financial_adjustments"
  ADD CONSTRAINT "financial_adjustments_main_agent_id_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "financial_adjustments_remittance_id_fkey"
    FOREIGN KEY ("remittance_id", "main_agent_id") REFERENCES "app"."remittances"("id", "main_agent_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "financial_adjustments_proposed_by_fkey"
    FOREIGN KEY ("proposed_by") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "financial_adjustments_decided_by_fkey"
    FOREIGN KEY ("decided_by") REFERENCES "app"."app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

REVOKE ALL ON TABLE "app"."financial_adjustments" FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE ON TABLE "app"."financial_adjustments" FROM app_runtime;
GRANT SELECT ON TABLE "app"."financial_adjustments" TO app_runtime;

CREATE FUNCTION "app"."adjustment_public"(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT jsonb_build_object(
    'id', id,
    'mainAgentId', main_agent_id,
    'kind', kind,
    'amountMinor', amount_minor,
    'remittanceId', remittance_id,
    'reference', reference,
    'status', status,
    'proposedBy', proposed_by,
    'decidedBy', decided_by
  )
  FROM app.financial_adjustments
  WHERE id = p_id;
$fn$;

CREATE FUNCTION "app"."adjustment_propose"(
  p_actor uuid,
  p_main uuid,
  p_kind text,
  p_amount bigint,
  p_currency text,
  p_remit uuid,
  p_reference text,
  p_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  existing app.financial_adjustments%ROWTYPE;
  created uuid;
  currency char(3);
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  PERFORM app.finance_assert_active(p_main, NULL, NULL);
  IF p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 200 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_kind = 'PREPAID_TOPUP' THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_remit IS NOT NULL OR p_reference IS NOT NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_kind = 'CREDIT_REPAYMENT' THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_remit IS NULL OR p_reference IS NULL OR length(btrim(p_reference)) = 0 THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_kind = 'REVERSAL' THEN
    IF p_amount IS NOT NULL OR p_remit IS NULL OR p_reference IS NOT NULL THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing
  FROM app.financial_adjustments
  WHERE main_agent_id = p_main AND idempotency_key = p_key;
  IF FOUND THEN
    IF existing.kind IS DISTINCT FROM p_kind
      OR existing.amount_minor IS DISTINCT FROM p_amount
      OR existing.remittance_id IS DISTINCT FROM p_remit
      OR existing.reference IS DISTINCT FROM p_reference
    THEN
      RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
    END IF;
    RETURN app.adjustment_public(existing.id);
  END IF;

  currency := CASE WHEN p_kind = 'PREPAID_TOPUP' THEN app.finance_enabled_currency(p_currency) ELSE NULL END;
  created := gen_random_uuid();
  INSERT INTO app.financial_adjustments (
    id, main_agent_id, kind, amount_minor, currency_code, remittance_id, reference,
    status, proposed_by, idempotency_key
  ) VALUES (
    created, p_main, p_kind, p_amount, currency, p_remit, p_reference,
    'PROPOSED', p_actor, p_key
  );
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_main, p_actor, 'adjustment_proposed', 'financial_adjustment', created,
    jsonb_build_object('kind', p_kind, 'status', 'PROPOSED')
  );
  RETURN app.adjustment_public(created);
END;
$fn$;

CREATE FUNCTION "app"."adjustment_approve"(p_actor uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  proposal app.financial_adjustments%ROWTYPE;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  SELECT * INTO proposal
  FROM app.financial_adjustments
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF proposal.proposed_by = p_actor THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF proposal.status = 'POSTED' THEN
    RETURN app.adjustment_public(proposal.id);
  END IF;
  IF proposal.status <> 'PROPOSED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;

  IF proposal.kind = 'PREPAID_TOPUP' THEN
    PERFORM app.finance_top_up(
      p_actor, proposal.main_agent_id, proposal.amount_minor, btrim(proposal.currency_code),
      'adjustment-' || proposal.id::text
    );
  ELSIF proposal.kind = 'CREDIT_REPAYMENT' THEN
    PERFORM app.finance_repay(
      p_actor, proposal.remittance_id, proposal.amount_minor, proposal.reference,
      'adjustment-' || proposal.id::text
    );
  ELSE
    PERFORM app.finance_reverse(
      p_actor, proposal.remittance_id, 'adjustment-' || proposal.id::text
    );
  END IF;

  UPDATE app.financial_adjustments
  SET status = 'POSTED', decided_by = p_actor, decided_at = clock_timestamp()
  WHERE id = proposal.id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    proposal.main_agent_id, p_actor, 'adjustment_posted', 'financial_adjustment', proposal.id,
    jsonb_build_object('kind', proposal.kind, 'status', 'POSTED')
  );
  RETURN app.adjustment_public(proposal.id);
END;
$fn$;

CREATE FUNCTION "app"."adjustment_reject"(p_actor uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  proposal app.financial_adjustments%ROWTYPE;
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  SELECT * INTO proposal
  FROM app.financial_adjustments
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF proposal.status = 'REJECTED' THEN
    RETURN app.adjustment_public(proposal.id);
  END IF;
  IF proposal.status <> 'PROPOSED' THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  UPDATE app.financial_adjustments
  SET status = 'REJECTED', decided_by = p_actor, decided_at = clock_timestamp()
  WHERE id = proposal.id;
  INSERT INTO app.audit_events (
    main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
  ) VALUES (
    proposal.main_agent_id, p_actor, 'adjustment_rejected', 'financial_adjustment', proposal.id,
    jsonb_build_object('kind', proposal.kind, 'status', 'REJECTED')
  );
  RETURN app.adjustment_public(proposal.id);
END;
$fn$;

CREATE FUNCTION "app"."adjustment_list"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  RETURN COALESCE((
    SELECT jsonb_agg(app.adjustment_public(id) ORDER BY created_at)
    FROM app.financial_adjustments
  ), '[]'::jsonb);
END;
$fn$;

CREATE FUNCTION "app"."reconcile_books"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  book jsonb := '[]'::jsonb;
BEGIN
  PERFORM app.finance_require_platform(p_actor);

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'journal_unbalanced', 'entityId', unbalanced.id)), '[]'::jsonb)
  INTO book
  FROM (
    SELECT e.id
    FROM app.journal_entries e
    JOIN app.journal_lines l ON l.journal_entry_id = e.id
    GROUP BY e.id
    HAVING SUM(l.debit_minor) <> SUM(l.credit_minor)
  ) unbalanced;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'captured_journal', 'entityId', h.id)), '[]'::jsonb)
  INTO book
  FROM app.funding_holds h
  WHERE h.status = 'CAPTURED'
    AND (
      SELECT count(*)
      FROM app.journal_entries e
      WHERE e.remittance_id = h.remittance_id
        AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
    ) <> 1;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'captured_amount', 'entityId', mismatched.id)), '[]'::jsonb)
  INTO book
  FROM (
    SELECT h.id
    FROM app.funding_holds h
    JOIN app.journal_entries e
      ON e.remittance_id = h.remittance_id
     AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
    JOIN app.journal_lines l ON l.journal_entry_id = e.id
    WHERE h.status = 'CAPTURED'
    GROUP BY h.id, h.amount_minor
    HAVING count(DISTINCT e.id) = 1 AND SUM(l.debit_minor) <> h.amount_minor
  ) mismatched;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'open_hold_has_journal', 'entityId', h.id)), '[]'::jsonb)
  INTO book
  FROM app.funding_holds h
  WHERE h.status = 'OPEN'
    AND EXISTS (
      SELECT 1 FROM app.journal_entries e
      WHERE e.remittance_id = h.remittance_id
        AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW', 'REVERSAL')
    );

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'released_capture_unreversed', 'entityId', h.id)), '[]'::jsonb)
  INTO book
  FROM app.funding_holds h
  WHERE h.status = 'RELEASED'
    AND (
      SELECT count(*) FROM app.journal_entries e
      WHERE e.remittance_id = h.remittance_id AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
    ) <> (
      SELECT count(*) FROM app.journal_entries e
      WHERE e.remittance_id = h.remittance_id AND e.kind = 'REVERSAL'
    )
    AND EXISTS (
      SELECT 1 FROM app.journal_entries e
      WHERE e.remittance_id = h.remittance_id AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
    );

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'receipt_allocation', 'entityId', broken.id)), '[]'::jsonb)
  INTO book
  FROM (
    SELECT r.id
    FROM app.receipts r
    LEFT JOIN app.receipt_allocations a ON a.receipt_id = r.id
    GROUP BY r.id, r.amount_minor
    HAVING COALESCE(SUM(a.amount_minor), 0) <> r.amount_minor
  ) broken;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'allocation_exceeds_hold', 'entityId', a.id)), '[]'::jsonb)
  INTO book
  FROM app.receipt_allocations a
  JOIN app.funding_holds h ON h.id = a.funding_hold_id
  WHERE a.amount_minor > h.amount_minor OR h.status <> 'CAPTURED';

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'branch_exposure', 'entityId', limits.id)), '[]'::jsonb)
  INTO book
  FROM app.sub_agent_limits limits
  WHERE (
    COALESCE((
      SELECT SUM(h.amount_minor) FROM app.funding_holds h
      WHERE h.sub_agent_id = limits.sub_agent_id
        AND h.status = 'CAPTURED'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
    - COALESCE((
      SELECT SUM(a.amount_minor)
      FROM app.receipt_allocations a
      JOIN app.funding_holds h ON h.id = a.funding_hold_id
      WHERE h.sub_agent_id = limits.sub_agent_id
        AND h.status = 'CAPTURED'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
    + COALESCE((
      SELECT SUM(h.amount_minor) FROM app.funding_holds h
      WHERE h.sub_agent_id = limits.sub_agent_id
        AND h.status = 'OPEN'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
  ) > limits.cap_minor;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'operator_exposure', 'entityId', limits.id)), '[]'::jsonb)
  INTO book
  FROM app.operator_limits limits
  WHERE (
    COALESCE((
      SELECT SUM(h.amount_minor) FROM app.funding_holds h
      WHERE h.membership_id = limits.membership_id
        AND h.status = 'CAPTURED'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
    - COALESCE((
      SELECT SUM(a.amount_minor)
      FROM app.receipt_allocations a
      JOIN app.funding_holds h ON h.id = a.funding_hold_id
      WHERE h.membership_id = limits.membership_id
        AND h.status = 'CAPTURED'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
    + COALESCE((
      SELECT SUM(h.amount_minor) FROM app.funding_holds h
      WHERE h.membership_id = limits.membership_id
        AND h.status = 'OPEN'
        AND btrim(h.currency_code) = btrim(limits.currency_code)
    ), 0)
  ) > limits.cap_minor;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'main_uncovered', 'entityId', shortfall.main_id)), '[]'::jsonb)
  INTO book
  FROM (
    SELECT m.id AS main_id
    FROM app.main_agents m
    JOIN app.currencies c ON c.is_enabled
    WHERE (
      COALESCE((
        SELECT SUM(l.debit_minor - l.credit_minor)
        FROM app.journal_lines l
        JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
        WHERE l.main_agent_id = m.id AND a.kind = 'PREPAID' AND btrim(a.currency_code) = btrim(c.code)
      ), 0)
      + COALESCE((
        SELECT f.approved_credit_minor FROM app.funding_facilities f
        WHERE f.main_agent_id = m.id AND btrim(f.currency_code) = btrim(c.code)
      ), 0)
      - COALESCE((
        SELECT SUM(l.debit_minor - l.credit_minor)
        FROM app.journal_lines l
        JOIN app.ledger_accounts a ON a.id = l.ledger_account_id
        WHERE l.main_agent_id = m.id AND a.kind = 'CREDIT_RECEIVABLE' AND btrim(a.currency_code) = btrim(c.code)
      ), 0)
      - COALESCE((
        SELECT SUM(h.amount_minor) FROM app.funding_holds h
        WHERE h.main_agent_id = m.id AND h.status = 'OPEN' AND btrim(h.currency_code) = btrim(c.code)
      ), 0)
    ) < 0
  ) shortfall;

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'paid_outcome', 'entityId', r.id)), '[]'::jsonb)
  INTO book
  FROM app.remittances r
  LEFT JOIN app.funding_holds h ON h.remittance_id = r.id
  WHERE r.status = 'PAID'
    AND (
      r.provider_resolution <> 'CONFIRMED'
      OR h.status IS DISTINCT FROM 'CAPTURED'
      OR NOT EXISTS (SELECT 1 FROM app.provider_events p WHERE p.remittance_id = r.id)
      OR (
        SELECT count(*) FROM app.journal_entries e
        WHERE e.remittance_id = r.id AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
      ) <> 1
    );

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'confirmed_not_paid', 'entityId', r.id)), '[]'::jsonb)
  INTO book
  FROM app.remittances r
  WHERE r.provider_resolution = 'CONFIRMED' AND r.status <> 'PAID';

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'unresolved_moved', 'entityId', r.id)), '[]'::jsonb)
  INTO book
  FROM app.remittances r
  WHERE r.status = 'PAYOUT_PENDING'
    AND r.provider_resolution IN ('SUBMITTED', 'UNKNOWN')
    AND (
      NOT EXISTS (
        SELECT 1 FROM app.funding_holds h
        WHERE h.remittance_id = r.id AND h.status = 'OPEN'
      )
      OR EXISTS (
        SELECT 1 FROM app.journal_entries e
        WHERE e.remittance_id = r.id AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
      )
    );

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'failed_still_open', 'entityId', r.id)), '[]'::jsonb)
  INTO book
  FROM app.remittances r
  WHERE r.status = 'FAILED'
    AND EXISTS (
      SELECT 1 FROM app.funding_holds h
      WHERE h.remittance_id = r.id AND h.status = 'OPEN'
    );

  SELECT book || COALESCE(jsonb_agg(jsonb_build_object('check', 'duplicate_capture', 'entityId', duplicate_capture.remittance_id)), '[]'::jsonb)
  INTO book
  FROM (
    SELECT e.remittance_id
    FROM app.journal_entries e
    WHERE e.remittance_id IS NOT NULL
      AND e.kind IN ('TRANSFER_DEBIT', 'CREDIT_DRAW')
    GROUP BY e.remittance_id
    HAVING count(*) > 1
  ) duplicate_capture;

  RETURN jsonb_build_object('findingCount', jsonb_array_length(book), 'findings', book);
END;
$fn$;

CREATE FUNCTION "app"."monitoring_signals"(p_actor uuid, p_older_than interval)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  cutoff interval := COALESCE(p_older_than, interval '15 minutes');
BEGIN
  PERFORM app.finance_require_platform(p_actor);
  RETURN jsonb_build_object(
    'stuckHolds', COALESCE((
      SELECT jsonb_agg(h.id)
      FROM app.funding_holds h
      WHERE h.status = 'OPEN' AND h.placed_at < clock_timestamp() - cutoff
    ), '[]'::jsonb),
    'failedScans', COALESCE((
      SELECT jsonb_agg(d.id)
      FROM app.customer_documents d
      WHERE d.scan_status = 'REJECTED'
    ), '[]'::jsonb),
    'pendingScans', COALESCE((
      SELECT jsonb_agg(d.id)
      FROM app.customer_documents d
      WHERE d.scan_status = 'PENDING' AND d.created_at < clock_timestamp() - cutoff
    ), '[]'::jsonb),
    'outboxFailures', COALESCE((
      SELECT jsonb_agg(o.id)
      FROM app.outbox_events o
      WHERE o.status = 'FAILED'
    ), '[]'::jsonb),
    'stuckOutbox', COALESCE((
      SELECT jsonb_agg(o.id)
      FROM app.outbox_events o
      WHERE o.status = 'PENDING' AND o.created_at < clock_timestamp() - cutoff
    ), '[]'::jsonb),
    'unresolvedSubmissions', COALESCE((
      SELECT jsonb_agg(r.id)
      FROM app.remittances r
      WHERE r.status = 'PAYOUT_PENDING'
        AND r.provider_resolution IN ('SUBMITTED', 'UNKNOWN')
    ), '[]'::jsonb)
  );
END;
$fn$;

REVOKE ALL ON FUNCTION app.adjustment_public(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.adjustment_propose(uuid, uuid, text, bigint, text, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.adjustment_approve(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.adjustment_reject(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.adjustment_list(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reconcile_books(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.monitoring_signals(uuid, interval) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.adjustment_propose(uuid, uuid, text, bigint, text, uuid, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.adjustment_approve(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.adjustment_reject(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.adjustment_list(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.reconcile_books(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.monitoring_signals(uuid, interval) TO app_runtime;
