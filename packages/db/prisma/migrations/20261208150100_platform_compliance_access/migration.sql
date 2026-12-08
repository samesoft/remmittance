-- A compliance user can review a customer document for any company.
-- The file still opens only after a clean scan in the final bucket.

ALTER TABLE "app"."role_menu_grants" DROP CONSTRAINT "role_menu_grants_role_check";

ALTER TABLE "app"."role_menu_grants" ADD CONSTRAINT "role_menu_grants_role_check" CHECK (
  "role" IN (
    'PLATFORM_ADMIN',
    'PLATFORM_FINANCE',
    'PLATFORM_COMPLIANCE',
    'MAIN_AGENT_ADMIN',
    'SUB_AGENT_ADMIN',
    'OPERATOR',
    'DOCUMENT_REVIEWER'
  )
);

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_COMPLIANCE', '/platform/customers')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION "app"."provision_platform_user"(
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
     OR p_role NOT IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE', 'PLATFORM_COMPLIANCE') THEN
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

CREATE OR REPLACE FUNCTION "app"."set_single_platform_role"(p_actor UUID, p_target UUID, p_role text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF p_actor = p_target OR p_role NOT IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE', 'PLATFORM_COMPLIANCE') THEN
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
  IF NOT EXISTS (
    SELECT 1 FROM app.platform_grants g WHERE g.app_user_id = p_target
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM app.platform_grants WHERE app_user_id = p_target AND role::text <> p_role;
  INSERT INTO app.platform_grants (app_user_id, role)
  VALUES (p_target, p_role::app.platform_role)
  ON CONFLICT (app_user_id, role) DO NOTHING;
  RETURN p_role;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."document_reviewer_for"(
  p_actor uuid,
  p_customer uuid
) RETURNS uuid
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
    AND m.role = 'DOCUMENT_REVIEWER'
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL
    AND t.deactivated_at IS NULL
    AND s.deactivated_at IS NULL
  LIMIT 1;
  IF mem_id IS NULL THEN
    SELECT g.id INTO mem_id
    FROM app.platform_grants g
    JOIN app.app_users u ON u.id = g.app_user_id
    WHERE g.app_user_id = p_actor
      AND g.role = 'PLATFORM_COMPLIANCE'
      AND u.disabled_at IS NULL
    LIMIT 1;
  END IF;
  IF mem_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
END;
$fn$;
