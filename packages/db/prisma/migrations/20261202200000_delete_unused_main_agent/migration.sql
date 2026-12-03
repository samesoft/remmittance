-- A platform admin can remove a main agent that has never moved money.
-- A remittance or a posted journal keeps the tenant, its history, and its sign-in.

CREATE FUNCTION "app"."delete_unused_main_agent"(p_actor UUID, p_main UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_table text;
  v_pass int;
  v_auth uuid;
  v_auth_ids uuid[];
BEGIN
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

  PERFORM 1 FROM app.main_agents WHERE id = p_main FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM app.remittances WHERE main_agent_id = p_main)
     OR EXISTS (SELECT 1 FROM app.journal_entries WHERE main_agent_id = p_main) THEN
    RAISE EXCEPTION 'has_transactions' USING ERRCODE = 'P0001';
  END IF;

  IF to_regclass('app.customer_documents') IS NOT NULL THEN
    UPDATE app.customer_documents
    SET previous_document_id = NULL
    WHERE main_agent_id = p_main;
  END IF;
  IF to_regclass('app.agent_documents') IS NOT NULL THEN
    UPDATE app.agent_documents
    SET previous_document_id = NULL
    WHERE main_agent_id = p_main;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT u.auth_user_id), ARRAY[]::uuid[])
    INTO v_auth_ids
  FROM app.app_users u
  JOIN app.memberships m ON m.app_user_id = u.id
  WHERE m.main_agent_id = p_main
    AND NOT EXISTS (SELECT 1 FROM app.platform_grants g WHERE g.app_user_id = u.id)
    AND NOT EXISTS (
      SELECT 1 FROM app.memberships other
      WHERE other.app_user_id = u.id
        AND other.main_agent_id <> p_main
    );

  FOR v_pass IN 1..25 LOOP
    FOR v_table IN
      SELECT c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = 'app'
        AND c.column_name = 'main_agent_id'
        AND t.table_type = 'BASE TABLE'
        AND c.table_name <> 'main_agents'
        AND c.table_name NOT IN (
          'remittances',
          'journal_entries',
          'journal_lines',
          'receipts',
          'receipt_allocations',
          'funding_holds',
          'remittance_agent_participations',
          'completed_send_facts'
        )
      ORDER BY c.table_name
    LOOP
      BEGIN
        EXECUTE format('DELETE FROM app.%I WHERE main_agent_id = $1', v_table) USING p_main;
      EXCEPTION
        WHEN foreign_key_violation THEN
          NULL;
      END;
    END LOOP;
  END LOOP;

  IF EXISTS (SELECT 1 FROM app.remittances WHERE main_agent_id = p_main)
     OR EXISTS (SELECT 1 FROM app.journal_entries WHERE main_agent_id = p_main) THEN
    RAISE EXCEPTION 'has_transactions' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM app.main_agents WHERE id = p_main;

  IF v_auth_ids IS NOT NULL THEN
    FOREACH v_auth IN ARRAY v_auth_ids LOOP
      BEGIN
        DELETE FROM app.app_users AS u
        WHERE u.auth_user_id = v_auth
          AND NOT EXISTS (SELECT 1 FROM app.memberships m WHERE m.app_user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM app.platform_grants g WHERE g.app_user_id = u.id);
      EXCEPTION
        WHEN foreign_key_violation THEN
          NULL;
      END;

      IF NOT EXISTS (SELECT 1 FROM app.app_users WHERE auth_user_id = v_auth) THEN
        BEGIN
          IF to_regclass('auth.identities') IS NOT NULL THEN
            DELETE FROM auth.identities WHERE user_id = v_auth;
          END IF;
          IF to_regclass('auth.sessions') IS NOT NULL THEN
            DELETE FROM auth.sessions WHERE user_id = v_auth;
          END IF;
          IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
            DELETE FROM auth.refresh_tokens WHERE user_id = v_auth::text;
          END IF;
          IF to_regclass('auth.users') IS NOT NULL THEN
            DELETE FROM auth.users WHERE id = v_auth;
          END IF;
        EXCEPTION
          WHEN foreign_key_violation OR undefined_column OR datatype_mismatch THEN
            NULL;
        END;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (p_actor, 'main_agent.deleted', 'main_agents', p_main, jsonb_build_object('reason', 'no_transactions'));
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."delete_unused_main_agent"(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."delete_unused_main_agent"(UUID, UUID) TO app_runtime;
