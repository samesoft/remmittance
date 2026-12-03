-- A branch administrator creates an operator with a username and password.
-- Nothing is emailed. A link lets that person choose a new password.

CREATE FUNCTION "app"."create_branch_operator"(
  p_actor UUID,
  p_branch UUID,
  p_name text,
  p_username text,
  p_password text,
  p_token_sha256 text,
  p_idempotency_key text
) RETURNS TABLE (membership_id UUID, sign_in_username text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_main UUID;
  v_name text := btrim(p_name);
  v_username text := lower(btrim(p_username));
  v_email text;
  v_auth UUID;
  v_app UUID;
  v_membership UUID;
BEGIN
  SELECT main_agent_id INTO v_main
  FROM app.sub_agents
  WHERE id = p_branch
    AND deactivated_at IS NULL;

  IF v_main IS NULL THEN
    IF EXISTS (SELECT 1 FROM app.sub_agents WHERE id = p_branch) THEN
      RAISE EXCEPTION 'inactive_branch' USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.app_user_id = p_actor
      AND m.sub_agent_id = p_branch
      AND m.role IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN')
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF v_name IS NULL OR char_length(v_name) < 1 OR char_length(v_name) > 200 THEN
    RAISE EXCEPTION 'username_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_username !~ '^[a-z0-9][a-z0-9._-]{1,31}$' THEN
    RAISE EXCEPTION 'username_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_password IS NULL OR char_length(p_password) < 1 THEN
    RAISE EXCEPTION 'password_empty' USING ERRCODE = '22023';
  END IF;
  IF char_length(p_password) > 72 THEN
    RAISE EXCEPTION 'password_too_long' USING ERRCODE = '22023';
  END IF;
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$' OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_email := v_username || '@staff.remit.local';
  IF EXISTS (SELECT 1 FROM auth.users AS auth_user WHERE lower(auth_user.email) = v_email) THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = '23505';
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
  VALUES (v_auth, v_name, false, p_actor, p_actor)
  RETURNING id INTO v_app;

  INSERT INTO app.memberships (main_agent_id, sub_agent_id, app_user_id, role, created_by, updated_by)
  VALUES (v_main, p_branch, v_app, 'OPERATOR', p_actor, p_actor)
  RETURNING id INTO v_membership;

  INSERT INTO app.staff_invitations (
    email, invitee_name, membership_role, main_agent_id, sub_agent_id, status,
    expires_at, accepted_at, token_sha256, delivery_status, idempotency_key,
    accepted_app_user_id, invited_by
  ) VALUES (
    v_email,
    v_name,
    'OPERATOR',
    v_main,
    p_branch,
    'ACCEPTED',
    clock_timestamp() + interval '7 days',
    clock_timestamp(),
    p_token_sha256,
    'PENDING',
    NULLIF(btrim(p_idempotency_key), ''),
    v_app,
    p_actor
  );

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (v_main, p_actor, 'staff.operator_created', 'app_users', v_app, jsonb_build_object('username', v_username));

  membership_id := v_membership;
  sign_in_username := v_username;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = '23505';
END;
$fn$;

CREATE FUNCTION "app"."update_password_from_link"(
  p_token_sha256 text,
  p_password text
) RETURNS TABLE (sign_in_username text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_invite app.staff_invitations%ROWTYPE;
  v_auth UUID;
  v_username text;
BEGIN
  IF p_token_sha256 IS NULL OR char_length(p_token_sha256) <> 64 THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_invite
  FROM app.staff_invitations
  WHERE token_sha256 = p_token_sha256
  FOR UPDATE;

  IF v_invite.id IS NULL OR v_invite.accepted_app_user_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_invite.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001';
  END IF;
  IF p_password IS NULL OR char_length(p_password) < 1 THEN
    RAISE EXCEPTION 'password_empty' USING ERRCODE = '22023';
  END IF;
  IF char_length(p_password) > 72 THEN
    RAISE EXCEPTION 'password_too_long' USING ERRCODE = '22023';
  END IF;

  SELECT auth_user_id INTO v_auth
  FROM app.app_users
  WHERE id = v_invite.accepted_app_user_id
    AND disabled_at IS NULL;

  IF v_auth IS NULL OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT lower(auth_user.email) INTO v_username
  FROM auth.users AS auth_user
  WHERE auth_user.id = v_auth;
  IF v_username LIKE '%@staff.remit.local' THEN
    v_username := split_part(v_username, '@', 1);
  END IF;

  UPDATE auth.users AS auth_user
  SET encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      updated_at = clock_timestamp()
  WHERE auth_user.id = v_auth;

  UPDATE app.app_users
  SET must_change_password = false,
      updated_at = clock_timestamp()
  WHERE id = v_invite.accepted_app_user_id;

  UPDATE app.staff_invitations
  SET token_sha256 = NULL,
      updated_at = clock_timestamp()
  WHERE id = v_invite.id;

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (v_invite.main_agent_id, v_invite.accepted_app_user_id, 'staff.password_updated_from_link', 'app_users', v_invite.accepted_app_user_id, '{}'::jsonb);

  sign_in_username := COALESCE(v_username, '');
  RETURN NEXT;
END;
$fn$;

CREATE FUNCTION "app"."reissue_password_link"(
  p_actor UUID,
  p_branch UUID,
  p_membership UUID,
  p_token_sha256 text
) RETURNS TABLE (sign_in_username text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_main UUID;
  v_app UUID;
  v_email text;
  v_name text;
  v_invite UUID;
BEGIN
  SELECT s.main_agent_id INTO v_main
  FROM app.sub_agents s
  WHERE s.id = p_branch
    AND s.deactivated_at IS NULL;

  IF v_main IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    WHERE m.app_user_id = p_actor
      AND m.sub_agent_id = p_branch
      AND m.role IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN')
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_token_sha256 IS NULL OR p_token_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT m.app_user_id, u.display_name, lower(auth_user.email)
    INTO v_app, v_name, v_email
  FROM app.memberships m
  JOIN app.app_users u ON u.id = m.app_user_id
  LEFT JOIN auth.users AS auth_user ON auth_user.id = u.auth_user_id
  WHERE m.id = p_membership
    AND m.sub_agent_id = p_branch
    AND m.main_agent_id = v_main
    AND m.deactivated_at IS NULL
    AND u.disabled_at IS NULL;

  IF v_app IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_email IS NULL OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_invite
  FROM app.staff_invitations
  WHERE accepted_app_user_id = v_app
    AND sub_agent_id = p_branch
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_invite IS NULL THEN
    INSERT INTO app.staff_invitations (
      email, invitee_name, membership_role, main_agent_id, sub_agent_id, status,
      expires_at, accepted_at, token_sha256, delivery_status, accepted_app_user_id, invited_by
    ) VALUES (
      v_email,
      COALESCE(NULLIF(btrim(v_name), ''), split_part(v_email, '@', 1)),
      'OPERATOR',
      v_main,
      p_branch,
      'ACCEPTED',
      clock_timestamp() + interval '7 days',
      clock_timestamp(),
      p_token_sha256,
      'PENDING',
      v_app,
      p_actor
    );
  ELSE
    UPDATE app.staff_invitations
    SET token_sha256 = p_token_sha256,
        expires_at = clock_timestamp() + interval '7 days',
        delivery_status = 'PENDING',
        updated_at = clock_timestamp()
    WHERE id = v_invite;
  END IF;

  sign_in_username := CASE
    WHEN v_email LIKE '%@staff.remit.local' THEN split_part(v_email, '@', 1)
    ELSE v_email
  END;
  RETURN NEXT;
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."create_branch_operator"(UUID, UUID, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."create_branch_operator"(UUID, UUID, text, text, text, text, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."update_password_from_link"(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."update_password_from_link"(text, text) TO app_runtime;
REVOKE ALL ON FUNCTION "app"."reissue_password_link"(UUID, UUID, UUID, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."reissue_password_link"(UUID, UUID, UUID, text) TO app_runtime;
