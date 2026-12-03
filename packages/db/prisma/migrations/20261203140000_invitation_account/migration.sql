-- An invited person chooses a username and password. The password has no strength rule.
-- It is written only to Auth, and the address is confirmed so sign-in does not wait for email.

CREATE FUNCTION "app"."create_invited_account"(
  p_token_sha256 text,
  p_username text,
  p_password text
) RETURNS TABLE (membership_id UUID, membership_role text, main_agent_id UUID, sub_agent_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v_invite app.staff_invitations%ROWTYPE;
  v_username text := lower(btrim(p_username));
  v_name text;
  v_email text;
  v_auth UUID;
  v_app UUID;
  v_membership UUID;
BEGIN
  IF p_token_sha256 IS NULL OR char_length(p_token_sha256) <> 64 THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_invite
  FROM app.staff_invitations
  WHERE token_sha256 = p_token_sha256
  FOR UPDATE;

  IF v_invite.id IS NULL OR v_invite.membership_role IS NULL OR v_invite.sub_agent_id IS NULL OR v_invite.main_agent_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_invite.status = 'ACCEPTED' THEN
    RAISE EXCEPTION 'already_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF v_invite.status <> 'PENDING' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_invite.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001';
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
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_email := v_username || '@staff.remit.local';
  v_name := COALESCE(NULLIF(btrim(v_invite.invitee_name), ''), v_username);
  IF char_length(v_name) > 200 THEN
    v_name := left(v_name, 200);
  END IF;

  IF EXISTS (
    SELECT 1 FROM auth.users AS auth_user WHERE lower(auth_user.email) = v_email
  ) THEN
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
  VALUES (v_auth, v_name, false, v_invite.invited_by, v_invite.invited_by)
  RETURNING id INTO v_app;

  UPDATE app.staff_invitations
  SET status = 'ACCEPTED',
      accepted_at = clock_timestamp(),
      accepted_app_user_id = v_app,
      updated_at = clock_timestamp()
  WHERE id = v_invite.id
    AND status = 'PENDING';

  INSERT INTO app.memberships (main_agent_id, sub_agent_id, app_user_id, role, created_by, updated_by)
  VALUES (v_invite.main_agent_id, v_invite.sub_agent_id, v_app, v_invite.membership_role, v_invite.invited_by, v_invite.invited_by)
  RETURNING id INTO v_membership;

  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_invite.main_agent_id,
    v_invite.invited_by,
    'staff.invitation_accepted',
    'app_users',
    v_app,
    jsonb_build_object('username', v_username)
  );

  membership_id := v_membership;
  membership_role := v_invite.membership_role::text;
  main_agent_id := v_invite.main_agent_id;
  sub_agent_id := v_invite.sub_agent_id;
  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'username_taken' USING ERRCODE = '23505';
END;
$fn$;

REVOKE ALL ON FUNCTION "app"."create_invited_account"(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."create_invited_account"(text, text, text) TO app_runtime;
