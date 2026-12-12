-- A platform administrator or platform finance user sets the maximum share of the
-- sending pool that a main agent may give a sub-agent in one country.
-- The ceiling does not post money, change a published fee plan, or rewrite a quote.

CREATE TABLE "app"."sub_agent_commission_ceilings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "country_code" CHAR(2) NOT NULL,
  "max_bps" INTEGER NOT NULL,
  "updated_by" UUID NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sub_agent_commission_ceilings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sub_agent_commission_ceilings_country" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "sub_agent_commission_ceilings_bps" CHECK ("max_bps" >= 0 AND "max_bps" <= 10000)
);

CREATE UNIQUE INDEX "sub_agent_commission_ceilings_country_key"
  ON "app"."sub_agent_commission_ceilings" ("country_code");

ALTER TABLE "app"."sub_agent_commission_ceilings"
  ADD CONSTRAINT "sub_agent_commission_ceilings_country_fkey"
    FOREIGN KEY ("country_code") REFERENCES "app"."country_catalog" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sub_agent_commission_ceilings_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."sub_agent_commissions" (
  "sub_agent_id" UUID NOT NULL,
  "country_code" CHAR(2) NOT NULL,
  "assigned_bps" INTEGER NOT NULL,
  "updated_by" UUID NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sub_agent_commissions_pkey" PRIMARY KEY ("sub_agent_id"),
  CONSTRAINT "sub_agent_commissions_country" CHECK ("country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "sub_agent_commissions_bps" CHECK ("assigned_bps" >= 0 AND "assigned_bps" <= 10000)
);

ALTER TABLE "app"."sub_agent_commissions"
  ADD CONSTRAINT "sub_agent_commissions_branch_fkey"
    FOREIGN KEY ("sub_agent_id") REFERENCES "app"."sub_agents" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sub_agent_commissions_country_fkey"
    FOREIGN KEY ("country_code") REFERENCES "app"."country_catalog" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sub_agent_commissions_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

REVOKE ALL ON TABLE "app"."sub_agent_commission_ceilings" FROM PUBLIC, app_runtime;
REVOKE ALL ON TABLE "app"."sub_agent_commissions" FROM PUBLIC, app_runtime;

CREATE FUNCTION "app"."commission_ceiling_actor"(p_actor uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM app.platform_grants AS grant_row
    JOIN app.app_users AS person ON person.id = grant_row.app_user_id
    WHERE grant_row.app_user_id = p_actor
      AND grant_row.role IN ('PLATFORM_ADMIN', 'PLATFORM_FINANCE')
      AND person.disabled_at IS NULL
  );
$fn$;

CREATE FUNCTION "app"."commission_ceilings_read"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
  IF NOT app.commission_ceiling_actor(p_actor) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'ceilings',
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'countryCode', btrim(ceiling.country_code),
          'countryName', catalog.name,
          'maxBps', ceiling.max_bps
        )
        ORDER BY catalog.name
      )
      FROM app.sub_agent_commission_ceilings AS ceiling
      JOIN app.country_catalog AS catalog ON catalog.code = ceiling.country_code
    ), '[]'::jsonb)
  );
END;
$fn$;

CREATE FUNCTION "app"."commission_ceiling_save"(p_actor uuid, p_country text, p_bps integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  ceiling_id uuid;
BEGIN
  IF NOT app.commission_ceiling_actor(p_actor) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  country := upper(btrim(p_country));
  IF country !~ '^[A-Z]{2}$'
     OR p_bps IS NULL
     OR p_bps < 0
     OR p_bps > 10000
     OR NOT EXISTS (SELECT 1 FROM app.country_catalog WHERE code = country) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.sub_agent_commission_ceilings (country_code, max_bps, updated_by)
  VALUES (country, p_bps, p_actor)
  ON CONFLICT (country_code) DO UPDATE
  SET max_bps = EXCLUDED.max_bps,
      updated_by = EXCLUDED.updated_by,
      updated_at = clock_timestamp()
  RETURNING id INTO ceiling_id;
  INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_actor,
    'sub_agent_commission_ceiling.save',
    'sub_agent_commission_ceiling',
    ceiling_id,
    jsonb_build_object('countryCode', country, 'maxBps', p_bps)
  );
  RETURN app.commission_ceilings_read(p_actor);
END;
$fn$;

CREATE FUNCTION "app"."commission_ceiling_remove"(p_actor uuid, p_country text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  country text;
  ceiling_id uuid;
BEGIN
  IF NOT app.commission_ceiling_actor(p_actor) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  country := upper(btrim(p_country));
  DELETE FROM app.sub_agent_commission_ceilings
  WHERE country_code = country
  RETURNING id INTO ceiling_id;
  IF ceiling_id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    p_actor,
    'sub_agent_commission_ceiling.remove',
    'sub_agent_commission_ceiling',
    ceiling_id,
    jsonb_build_object('countryCode', country)
  );
  RETURN app.commission_ceilings_read(p_actor);
END;
$fn$;

CREATE FUNCTION "app"."sub_agent_commission_read"(p_actor uuid, p_branch uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
  body jsonb;
BEGIN
  SELECT branch.main_agent_id INTO tenant
  FROM app.sub_agents AS branch
  JOIN app.main_agents AS agent ON agent.id = branch.main_agent_id
  JOIN app.memberships AS membership ON membership.main_agent_id = agent.id
  JOIN app.app_users AS person ON person.id = membership.app_user_id
  WHERE branch.id = p_branch
    AND membership.app_user_id = p_actor
    AND membership.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
    AND membership.access_status = 'ACTIVE'
    AND membership.deactivated_at IS NULL
    AND person.disabled_at IS NULL
    AND agent.deactivated_at IS NULL
    AND branch.deactivated_at IS NULL;
  IF tenant IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  SELECT jsonb_build_object(
    'countryCode', NULLIF(btrim(branch.country_code), ''),
    'countryName', catalog.name,
    'ceilingBps', ceiling.max_bps,
    'assignedBps', assignment.assigned_bps
  )
  INTO body
  FROM app.sub_agents AS branch
  LEFT JOIN app.country_catalog AS catalog ON catalog.code = branch.country_code
  LEFT JOIN app.sub_agent_commission_ceilings AS ceiling ON ceiling.country_code = branch.country_code
  LEFT JOIN app.sub_agent_commissions AS assignment ON assignment.sub_agent_id = branch.id
  WHERE branch.id = p_branch;
  RETURN body;
END;
$fn$;

CREATE FUNCTION "app"."sub_agent_commission_save"(p_actor uuid, p_branch uuid, p_bps integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
  country text;
  ceiling integer;
BEGIN
  SELECT branch.main_agent_id, NULLIF(upper(btrim(branch.country_code)), '')
  INTO tenant, country
  FROM app.sub_agents AS branch
  JOIN app.main_agents AS agent ON agent.id = branch.main_agent_id
  JOIN app.memberships AS membership ON membership.main_agent_id = agent.id
  JOIN app.app_users AS person ON person.id = membership.app_user_id
  WHERE branch.id = p_branch
    AND membership.app_user_id = p_actor
    AND membership.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
    AND membership.access_status = 'ACTIVE'
    AND membership.deactivated_at IS NULL
    AND person.disabled_at IS NULL
    AND agent.deactivated_at IS NULL
    AND branch.deactivated_at IS NULL;
  IF tenant IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  IF country IS NULL OR country !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'no_country' USING ERRCODE = 'P0001';
  END IF;
  IF p_bps IS NULL OR p_bps < 0 OR p_bps > 10000 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT max_bps INTO ceiling
  FROM app.sub_agent_commission_ceilings
  WHERE country_code = country;
  IF ceiling IS NULL THEN
    RAISE EXCEPTION 'no_ceiling' USING ERRCODE = 'P0001';
  END IF;
  IF p_bps > ceiling THEN
    RAISE EXCEPTION 'above_ceiling' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO app.sub_agent_commissions (sub_agent_id, country_code, assigned_bps, updated_by)
  VALUES (p_branch, country, p_bps, p_actor)
  ON CONFLICT (sub_agent_id) DO UPDATE
  SET country_code = EXCLUDED.country_code,
      assigned_bps = EXCLUDED.assigned_bps,
      updated_by = EXCLUDED.updated_by,
      updated_at = clock_timestamp();
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    tenant,
    p_actor,
    'sub_agent_commission.save',
    'sub_agent_commission',
    p_branch,
    jsonb_build_object('countryCode', country, 'assignedBps', p_bps, 'ceilingBps', ceiling)
  );
  RETURN app.sub_agent_commission_read(p_actor, p_branch);
END;
$fn$;

CREATE FUNCTION "app"."sub_agent_commission_clear"(p_actor uuid, p_branch uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  tenant uuid;
BEGIN
  SELECT branch.main_agent_id INTO tenant
  FROM app.sub_agents AS branch
  JOIN app.main_agents AS agent ON agent.id = branch.main_agent_id
  JOIN app.memberships AS membership ON membership.main_agent_id = agent.id
  JOIN app.app_users AS person ON person.id = membership.app_user_id
  WHERE branch.id = p_branch
    AND membership.app_user_id = p_actor
    AND membership.role IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
    AND membership.access_status = 'ACTIVE'
    AND membership.deactivated_at IS NULL
    AND person.disabled_at IS NULL
    AND agent.deactivated_at IS NULL
    AND branch.deactivated_at IS NULL;
  IF tenant IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  DELETE FROM app.sub_agent_commissions WHERE sub_agent_id = p_branch;
  INSERT INTO app.audit_events (main_agent_id, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    tenant,
    p_actor,
    'sub_agent_commission.clear',
    'sub_agent_commission',
    p_branch,
    '{}'::jsonb
  );
  RETURN app.sub_agent_commission_read(p_actor, p_branch);
END;
$fn$;

CREATE FUNCTION "app"."sub_agent_commission_bps"(p_branch uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
  SELECT CASE
    WHEN assignment.assigned_bps IS NULL THEN NULL
    WHEN ceiling.max_bps IS NULL THEN assignment.assigned_bps
    ELSE LEAST(assignment.assigned_bps, ceiling.max_bps)
  END
  FROM app.sub_agents AS branch
  LEFT JOIN app.sub_agent_commissions AS assignment ON assignment.sub_agent_id = branch.id
  LEFT JOIN app.sub_agent_commission_ceilings AS ceiling ON ceiling.country_code = branch.country_code
  WHERE branch.id = p_branch;
$fn$;

REVOKE ALL ON FUNCTION "app"."commission_ceiling_actor"(uuid) FROM PUBLIC, app_runtime;
REVOKE ALL ON FUNCTION "app"."commission_ceilings_read"(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."commission_ceiling_save"(uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."commission_ceiling_remove"(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agent_commission_read"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agent_commission_save"(uuid, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agent_commission_clear"(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agent_commission_bps"(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "app"."commission_ceilings_read"(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."commission_ceiling_save"(uuid, text, integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."commission_ceiling_remove"(uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agent_commission_read"(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agent_commission_save"(uuid, uuid, integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agent_commission_clear"(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agent_commission_bps"(uuid) TO app_runtime;

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES
  ('PLATFORM_ADMIN', '/platform/settings/sub-agent-commission'),
  ('PLATFORM_FINANCE', '/platform/settings/sub-agent-commission')
ON CONFLICT DO NOTHING;
