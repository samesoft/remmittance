-- The signed-in person can change their own username and password.
-- The current password must match. A blank new password keeps the current one.
-- The password is written only to Auth. This does not change roles or funding.

CREATE FUNCTION "app"."update_own_sign_in"(
  p_actor UUID,
  p_username text,
  p_current text,
  p_new text
) RETURNS TABLE (sign_in_username text, password_changed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_auth UUID;
  v_username text := lower(btrim(p_username));
  v_email text;
  v_change boolean := p_new IS NOT NULL AND char_length(p_new) > 0;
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
     OR v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
     OR (v_change AND char_length(p_new) > 72) THEN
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

  v_email := v_username || '@staff.remit.local';

  IF EXISTS (
    SELECT 1
    FROM auth.users AS auth_user
    WHERE lower(auth_user.email) = v_email
      AND auth_user.id <> v_auth
  ) THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = 'P0001';
  END IF;

  UPDATE auth.users AS auth_user
  SET email = v_email,
      email_confirmed_at = clock_timestamp(),
      encrypted_password = CASE
        WHEN v_change THEN extensions.crypt(p_new, extensions.gen_salt('bf'))
        ELSE auth_user.encrypted_password
      END,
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

  IF v_change THEN
    UPDATE app.app_users
    SET must_change_password = false,
        updated_at = clock_timestamp()
    WHERE id = p_actor;
  END IF;

  SELECT m.main_agent_id INTO v_main
  FROM app.memberships m
  WHERE m.app_user_id = p_actor
  ORDER BY m.created_at
  LIMIT 1;

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_main,
    p_actor,
    'staff.sign_in_updated',
    'app_users',
    p_actor,
    jsonb_build_object('username', v_username, 'password_changed', v_change)
  );

  sign_in_username := v_username;
  password_changed := v_change;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = 'P0001';
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."update_own_sign_in"(UUID, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."update_own_sign_in"(UUID, text, text, text) TO app_runtime;
