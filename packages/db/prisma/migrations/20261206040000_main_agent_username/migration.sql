-- A platform admin can change a main-agent administrator's username while setting a temporary password.
-- The sign-in address becomes <username>@staff.remit.local. The password is written only to Auth.
-- A blank username keeps the current one. This does not post money or change the role.

DROP FUNCTION "app"."set_main_agent_temporary_password"(UUID, UUID, text);

CREATE FUNCTION "app"."set_main_agent_temporary_password"(
  p_actor UUID,
  p_main UUID,
  p_password text,
  p_username text DEFAULT NULL
) RETURNS TABLE (app_user_id UUID, sign_in_username text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_app UUID;
  v_auth UUID;
  v_username text;
  v_email text;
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

  IF p_username IS NOT NULL AND btrim(p_username) <> '' THEN
    v_username := lower(btrim(p_username));
  END IF;

  IF v_username IS NULL
     OR v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
     OR p_password IS NULL
     OR char_length(p_password) < 8
     OR char_length(p_password) > 72
     OR lower(p_password) = v_username THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  v_email := v_username || '@staff.remit.local';

  IF EXISTS (
    SELECT 1
    FROM auth.users AS auth_user
    WHERE lower(auth_user.email) = v_email
      AND auth_user.id <> v_auth
  ) THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = '23505';
  END IF;

  UPDATE auth.users AS auth_user
  SET email = v_email,
      email_confirmed_at = COALESCE(auth_user.email_confirmed_at, clock_timestamp()),
      encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      updated_at = clock_timestamp()
  WHERE auth_user.id = v_auth;

  UPDATE auth.identities AS ident
  SET identity_data = jsonb_set(
        COALESCE(ident.identity_data, '{}'::jsonb),
        '{email}',
        to_jsonb(v_email),
        true
      ),
      updated_at = clock_timestamp()
  WHERE ident.user_id = v_auth
    AND ident.provider = 'email';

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
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = '23505';
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."set_main_agent_temporary_password"(UUID, UUID, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."set_main_agent_temporary_password"(UUID, UUID, text, text) TO app_runtime;
