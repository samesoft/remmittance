-- A platform administrator can change a platform user's username and password.
-- The current password must match. The new password is written only to Auth.

CREATE FUNCTION "app"."update_platform_sign_in"(
  p_actor UUID,
  p_target UUID,
  p_username text,
  p_current text,
  p_new text
) RETURNS TABLE (app_user_id UUID, sign_in_username text, sign_in_email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_username text := lower(btrim(p_username));
  v_email text;
  v_auth UUID;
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

  SELECT u.auth_user_id INTO v_auth
  FROM app.app_users u
  WHERE u.id = p_target
    AND EXISTS (SELECT 1 FROM app.platform_grants g WHERE g.app_user_id = u.id);

  IF v_auth IS NULL OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
     OR p_current IS NULL
     OR char_length(p_current) < 1
     OR char_length(p_current) > 72
     OR p_new IS NULL
     OR char_length(p_new) < 8
     OR char_length(p_new) > 72
     OR lower(p_new) = v_username THEN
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
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
  END IF;

  UPDATE auth.users AS auth_user
  SET email = v_email,
      encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')),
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

  app_user_id := p_target;
  sign_in_username := v_username;
  sign_in_email := v_email;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."update_platform_sign_in"(UUID, UUID, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."update_platform_sign_in"(UUID, UUID, text, text, text) TO app_runtime;
