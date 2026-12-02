-- A role shows the menu routes assigned to it. A platform user keeps one platform role.

CREATE TABLE "app"."role_menu_grants" (
  "role" text NOT NULL,
  "href" text NOT NULL,
  CONSTRAINT "role_menu_grants_pkey" PRIMARY KEY ("role", "href"),
  CONSTRAINT "role_menu_grants_role_check" CHECK (
    "role" IN (
      'PLATFORM_ADMIN',
      'PLATFORM_FINANCE',
      'MAIN_AGENT_ADMIN',
      'SUB_AGENT_ADMIN',
      'OPERATOR',
      'DOCUMENT_REVIEWER'
    )
  )
);

INSERT INTO "app"."role_menu_grants" ("role", "href") VALUES
  ('PLATFORM_ADMIN', '/platform/company'),
  ('PLATFORM_ADMIN', '/platform/users'),
  ('PLATFORM_ADMIN', '/platform/role-menus'),
  ('PLATFORM_ADMIN', '/platform/main-agents'),
  ('PLATFORM_ADMIN', '/platform/settings/customer-forms'),
  ('PLATFORM_ADMIN', '/platform/settings/agent-requirements'),
  ('PLATFORM_ADMIN', '/platform/settings/local-issuer'),
  ('PLATFORM_ADMIN', '/platform/settings/sending-rules'),
  ('PLATFORM_ADMIN', '/platform/settings/transfer-purposes'),
  ('PLATFORM_ADMIN', '/platform/settings/fees'),
  ('PLATFORM_FINANCE', '/desk/funding'),
  ('PLATFORM_FINANCE', '/platform/settings/fees'),
  ('PLATFORM_FINANCE', '/desk/reconciliation'),
  ('PLATFORM_FINANCE', '/desk/controls'),
  ('MAIN_AGENT_ADMIN', '/agent'),
  ('MAIN_AGENT_ADMIN', '/agent/sub-agents'),
  ('MAIN_AGENT_ADMIN', '/agent/users'),
  ('MAIN_AGENT_ADMIN', '/agent/legal-profile'),
  ('MAIN_AGENT_ADMIN', '/desk/funding'),
  ('MAIN_AGENT_ADMIN', '/desk/reconciliation'),
  ('MAIN_AGENT_ADMIN', '/desk/controls'),
  ('MAIN_AGENT_ADMIN', '/desk/organization'),
  ('SUB_AGENT_ADMIN', '/branch'),
  ('SUB_AGENT_ADMIN', '/branch/users'),
  ('SUB_AGENT_ADMIN', '/branch/legal-profile'),
  ('OPERATOR', '/desk'),
  ('OPERATOR', '/desk/transfers/new'),
  ('OPERATOR', '/desk/intake'),
  ('OPERATOR', '/desk/payout'),
  ('OPERATOR', '/desk/customers'),
  ('DOCUMENT_REVIEWER', '/desk'),
  ('DOCUMENT_REVIEWER', '/desk/intake'),
  ('DOCUMENT_REVIEWER', '/desk/compliance');

GRANT SELECT, INSERT, DELETE ON "app"."role_menu_grants" TO app_runtime;

CREATE FUNCTION "app"."set_single_platform_role"(p_actor UUID, p_target UUID, p_role text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF p_actor = p_target OR p_role NOT IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE') THEN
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

REVOKE ALL ON FUNCTION "app"."set_single_platform_role"(UUID, UUID, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app"."set_single_platform_role"(UUID, UUID, text) TO app_runtime;
