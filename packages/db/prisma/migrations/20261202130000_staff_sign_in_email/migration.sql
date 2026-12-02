-- Returns the sign-in email for an application user. The address stays in Auth.

CREATE FUNCTION "app"."sign_in_email"(p_auth UUID) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  result text;
BEGIN
  IF to_regclass('auth.users') IS NULL OR p_auth IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.app_users WHERE auth_user_id = p_auth) THEN
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT email FROM auth.users WHERE id = $1' INTO result USING p_auth;
  RETURN result;
END;
$fn$;

GRANT EXECUTE ON FUNCTION "app"."sign_in_email"(UUID) TO app_runtime;
