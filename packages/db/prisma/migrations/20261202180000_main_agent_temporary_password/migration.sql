-- A main-agent administrator is created with a temporary password in Auth.
-- The password is not stored in application tables and no invitation email is sent.

ALTER TABLE "app"."app_users"
  ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION "app"."provision_main_agent_admin"(
  p_actor UUID,
  p_main UUID,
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
  v_branch UUID;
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

  IF NOT EXISTS (SELECT 1 FROM app.main_agents WHERE id = p_main) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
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
    WHERE m.main_agent_id = p_main
      AND m.role IN ('MAIN_AGENT_ADMIN', 'MAIN_ADMIN')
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

  SELECT id INTO v_branch
  FROM app.sub_agents
  WHERE main_agent_id = p_main
  ORDER BY created_at, id
  LIMIT 1;

  IF v_branch IS NULL THEN
    v_branch := pg_catalog.gen_random_uuid();
    INSERT INTO app.sub_agents (id, main_agent_id, code, name, status, created_by, updated_by)
    SELECT v_branch, id, 'main', COALESCE(legal_name, name), 'ACTIVE', p_actor, p_actor
    FROM app.main_agents
    WHERE id = p_main;
  END IF;

  INSERT INTO app.memberships (main_agent_id, sub_agent_id, app_user_id, role, created_by, updated_by)
  VALUES (p_main, v_branch, v_app, 'MAIN_AGENT_ADMIN', p_actor, p_actor);

  UPDATE app.staff_invitations
  SET status = 'REVOKED'
  WHERE main_agent_id = p_main
    AND status = 'PENDING'
    AND membership_role IN ('MAIN_AGENT_ADMIN', 'MAIN_ADMIN');

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (p_main, p_actor, 'staff.temporary_password_set', 'app_users', v_app, jsonb_build_object('username', v_username));

  app_user_id := v_app;
  sign_in_username := v_username;
  sign_in_email := v_email;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
END;
$fn$;

CREATE FUNCTION "app"."set_main_agent_temporary_password"(
  p_actor UUID,
  p_main UUID,
  p_password text
) RETURNS TABLE (app_user_id UUID, sign_in_username text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_app UUID;
  v_auth UUID;
  v_username text;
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

  SELECT u.id, u.auth_user_id
    INTO v_app, v_auth
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  WHERE m.main_agent_id = p_main
    AND m.role IN ('MAIN_AGENT_ADMIN', 'MAIN_ADMIN')
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL
  ORDER BY m.created_at, m.id
  LIMIT 1;

  IF v_app IS NULL OR v_auth IS NULL OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT split_part(lower(auth_user.email), '@', 1)
    INTO v_username
  FROM auth.users AS auth_user
  WHERE auth_user.id = v_auth;

  IF v_username IS NULL
     OR p_password IS NULL
     OR char_length(p_password) < 8
     OR char_length(p_password) > 72
     OR lower(p_password) = v_username THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  UPDATE auth.users AS auth_user
  SET encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      updated_at = clock_timestamp()
  WHERE auth_user.id = v_auth;

  UPDATE app.app_users
  SET must_change_password = true,
      updated_by = p_actor,
      updated_at = clock_timestamp()
  WHERE id = v_app;

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (p_main, p_actor, 'staff.temporary_password_set', 'app_users', v_app, jsonb_build_object('username', v_username));

  app_user_id := v_app;
  sign_in_username := v_username;
  RETURN NEXT;
END;
$fn$;

CREATE FUNCTION "app"."change_own_password"(
  p_actor UUID,
  p_current text,
  p_new text
) RETURNS TABLE (app_user_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_auth UUID;
  v_username text;
  v_main UUID;
BEGIN
  SELECT u.auth_user_id INTO v_auth
  FROM app.app_users u
  WHERE u.id = p_actor
    AND u.disabled_at IS NULL;

  IF v_auth IS NULL OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_current IS NULL
     OR char_length(p_current) < 1
     OR char_length(p_current) > 72
     OR p_new IS NULL
     OR char_length(p_new) < 8
     OR char_length(p_new) > 72 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users AS auth_user
    WHERE auth_user.id = v_auth
      AND auth_user.encrypted_password = extensions.crypt(p_current, auth_user.encrypted_password)
  ) THEN
    RAISE EXCEPTION 'current_password' USING ERRCODE = '28P01';
  END IF;

  SELECT split_part(lower(auth_user.email), '@', 1)
    INTO v_username
  FROM auth.users AS auth_user
  WHERE auth_user.id = v_auth;

  IF v_username IS NULL OR lower(p_new) = v_username THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  UPDATE auth.users AS auth_user
  SET encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')),
      updated_at = clock_timestamp()
  WHERE auth_user.id = v_auth;

  UPDATE app.app_users
  SET must_change_password = false,
      updated_at = clock_timestamp()
  WHERE id = p_actor;

  SELECT m.main_agent_id INTO v_main
  FROM app.memberships m
  WHERE m.app_user_id = p_actor
  ORDER BY m.created_at
  LIMIT 1;

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (v_main, p_actor, 'staff.password_changed', 'app_users', p_actor, '{}'::jsonb);

  app_user_id := p_actor;
  RETURN NEXT;
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."provision_main_agent_admin"(UUID, UUID, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."provision_main_agent_admin"(UUID, UUID, text, text, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."set_main_agent_temporary_password"(UUID, UUID, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."set_main_agent_temporary_password"(UUID, UUID, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."change_own_password"(UUID, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."change_own_password"(UUID, text, text) TO app_runtime;
