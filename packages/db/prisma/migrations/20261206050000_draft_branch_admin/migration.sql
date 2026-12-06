-- A new branch is DRAFT. The before-write trigger stamps deactivated_at on a draft,
-- which means it cannot spend. It does not mean the branch is missing.
-- Creating its administrator must still see that draft. A suspended branch stays refused.
-- This does not post a cap or any money.

CREATE OR REPLACE FUNCTION "app"."provision_branch_admin"(
  p_actor UUID,
  p_branch UUID,
  p_name text,
  p_username text,
  p_password text
) RETURNS TABLE (app_user_id UUID, sign_in_username text, sign_in_email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_name text := btrim(p_name);
  v_username text := lower(btrim(p_username));
  v_email text;
  v_auth UUID;
  v_app UUID;
  v_main UUID;
  v_status app.organization_status;
BEGIN
  SELECT main_agent_id, status INTO v_main, v_status
  FROM app.sub_agents
  WHERE id = p_branch;

  IF v_main IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_status IS DISTINCT FROM 'DRAFT' AND v_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'inactive' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.app_user_id = p_actor
      AND m.main_agent_id = v_main
      AND m.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('auth.users') IS NULL
     OR v_name IS NULL
     OR char_length(v_name) < 1
     OR char_length(v_name) > 200
     OR v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
     OR p_password IS NULL
     OR char_length(p_password) < 8
     OR char_length(p_password) > 72
     OR lower(p_password) = v_username THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.sub_agent_id = p_branch
      AND m.role IN ('SUB_AGENT_ADMIN', 'BRANCH_ADMIN')
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
  END IF;

  v_email := v_username || '@staff.remit.local';

  IF EXISTS (
    SELECT 1 FROM auth.users AS auth_user WHERE lower(auth_user.email) = v_email
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
  END IF;

  v_auth := pg_catalog.gen_random_uuid();
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_super_admin
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_auth,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    clock_timestamp(),
    '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name', v_name),
    clock_timestamp(),
    clock_timestamp(),
    false
  );

  INSERT INTO auth.identities (user_id, identity_data, provider, provider_id, created_at, updated_at)
  VALUES (
    v_auth,
    jsonb_build_object('sub', v_auth::text, 'email', v_email, 'email_verified', true),
    'email',
    v_auth::text,
    clock_timestamp(),
    clock_timestamp()
  );

  INSERT INTO app.app_users (auth_user_id, display_name, must_change_password, created_by, updated_by)
  VALUES (v_auth, v_name, true, p_actor, p_actor)
  RETURNING id INTO v_app;

  INSERT INTO app.memberships (main_agent_id, sub_agent_id, app_user_id, role, created_by, updated_by)
  VALUES (v_main, p_branch, v_app, 'SUB_AGENT_ADMIN', p_actor, p_actor);

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (v_main, p_actor, 'staff.temporary_password_set', 'app_users', v_app, jsonb_build_object('username', v_username));

  app_user_id := v_app;
  sign_in_username := v_username;
  sign_in_email := v_email;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
END;
$fn$;
