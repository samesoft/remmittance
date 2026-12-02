-- The first version's output column email collided with auth.users.email.

DROP FUNCTION "app"."provision_platform_user"(UUID, text, text, text, text);

CREATE FUNCTION "app"."provision_platform_user"(
  p_actor UUID,
  p_name text,
  p_username text,
  p_password text,
  p_role text
) RETURNS TABLE (app_user_id UUID, sign_in_username text, sign_in_email text, platform_role text)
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

  IF to_regclass('auth.users') IS NULL
     OR v_name IS NULL
     OR char_length(v_name) < 1
     OR char_length(v_name) > 200
     OR v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
     OR p_password IS NULL
     OR char_length(p_password) < 8
     OR char_length(p_password) > 72
     OR lower(p_password) = v_username
     OR p_role NOT IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE') THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;

  v_email := v_username || '@staff.remit.local';

  IF EXISTS (
    SELECT 1
    FROM auth.users AS auth_user
    WHERE lower(auth_user.email) = v_email
  ) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
  END IF;

  v_auth := pg_catalog.gen_random_uuid();
  INSERT INTO auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    is_super_admin
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_auth,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    clock_timestamp(),
    '',
    '',
    '',
    '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name', v_name),
    clock_timestamp(),
    clock_timestamp(),
    false
  );

  INSERT INTO auth.identities (
    user_id,
    identity_data,
    provider,
    provider_id,
    created_at,
    updated_at,
    email
  ) VALUES (
    v_auth,
    jsonb_build_object('sub', v_auth::text, 'email', v_email, 'email_verified', true),
    'email',
    v_auth::text,
    clock_timestamp(),
    clock_timestamp(),
    v_email
  );

  INSERT INTO app.app_users (auth_user_id, display_name, created_by, updated_by)
  VALUES (v_auth, v_name, p_actor, p_actor)
  RETURNING id INTO v_app;

  INSERT INTO app.platform_grants (app_user_id, role)
  VALUES (v_app, p_role::app.platform_role);

  app_user_id := v_app;
  sign_in_username := v_username;
  sign_in_email := v_email;
  platform_role := p_role;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23505';
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."provision_platform_user"(UUID, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."provision_platform_user"(UUID, text, text, text, text) TO app_runtime;
