-- The table list includes the newest timestamp, and a preview includes column
-- types and primary keys. Clear can remove referencing tables only when asked.

CREATE OR REPLACE FUNCTION "app"."database_table_catalog"(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  rec record;
  counted bigint;
  listed jsonb := '[]'::jsonb;
  stamp_column text;
  stamp_value text;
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

  FOR rec IN
    SELECT c.relname AS name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relkind = 'r'
    ORDER BY c.relname
  LOOP
    stamp_column := NULL;
    stamp_value := NULL;
    EXECUTE format('SELECT count(*) FROM app.%I', rec.name) INTO counted;
    SELECT a.attname INTO stamp_column
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    WHERE n.nspname = 'app'
      AND c.relname = rec.name
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attname IN ('created_at', 'recorded_at', 'updated_at')
      AND t.typname IN ('timestamptz', 'timestamp')
    ORDER BY CASE a.attname
      WHEN 'created_at' THEN 0
      WHEN 'recorded_at' THEN 1
      ELSE 2
    END
    LIMIT 1;
    IF stamp_column IS NOT NULL THEN
      EXECUTE format(
        'SELECT to_char(max(%I) AT TIME ZONE %L, %L) FROM app.%I',
        stamp_column,
        'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"',
        rec.name
      ) INTO stamp_value;
    END IF;
    listed := listed || jsonb_build_array(jsonb_build_object(
      'name', rec.name,
      'rowCount', counted,
      'lastEntry', CASE WHEN stamp_value IS NULL THEN 'null'::jsonb ELSE to_jsonb(stamp_value) END
    ));
  END LOOP;
  RETURN listed;
END;
$fn$;

CREATE OR REPLACE FUNCTION "app"."database_table_rows"(p_actor uuid, p_table text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  safe_limit integer;
  hidden jsonb;
  cols text;
  visible jsonb;
  payload jsonb;
  total bigint;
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
  IF p_table IS NULL OR p_table !~ '^[a-z_][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relname = p_table
      AND c.relkind = 'r'
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  safe_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 200);

  SELECT
    COALESCE(jsonb_agg(column_name ORDER BY attnum) FILTER (WHERE secret), '[]'::jsonb),
    string_agg(format('%I::text AS %I', column_name, column_name), ', ' ORDER BY attnum) FILTER (WHERE NOT secret),
    COALESCE(jsonb_agg(
      jsonb_build_object('name', column_name, 'dataType', data_type, 'primaryKey', is_primary)
      ORDER BY attnum
    ) FILTER (WHERE NOT secret), '[]'::jsonb)
  INTO hidden, cols, visible
  FROM (
    SELECT
      a.attname AS column_name,
      a.attnum,
      CASE t.typname
        WHEN 'timestamptz' THEN 'timestamp'
        WHEN 'timestamp' THEN 'timestamp'
        WHEN 'bpchar' THEN 'char'
        ELSE t.typname
      END AS data_type,
      EXISTS (
        SELECT 1
        FROM pg_catalog.pg_index i
        WHERE i.indrelid = c.oid
          AND i.indisprimary
          AND a.attnum = ANY (i.indkey)
      ) AS is_primary,
      (
        t.typname = 'bytea'
        OR (
          a.attname <> 'must_change_password'
          AND a.attname ~* '(^|_)(password|passwd|secret|token|object_key|storage_bucket|storage_key|bucket|file_hash|content_hash|checksum|sha256|code_hash|request_hash|registration_hash)($|_)'
        )
      ) AS secret
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    WHERE n.nspname = 'app'
      AND c.relname = p_table
      AND a.attnum > 0
      AND NOT a.attisdropped
  ) columns;

  EXECUTE format('SELECT count(*) FROM app.%I', p_table) INTO total;

  IF cols IS NULL THEN
    payload := '[]'::jsonb;
  ELSE
    EXECUTE format(
      'SELECT COALESCE(jsonb_agg(to_jsonb(s)), ''[]''::jsonb) FROM (SELECT %s FROM app.%I LIMIT %s) s',
      cols,
      p_table,
      safe_limit
    ) INTO payload;
  END IF;

  RETURN jsonb_build_object(
    'name', p_table,
    'rowCount', total,
    'columns', visible,
    'rows', payload,
    'hiddenColumns', hidden,
    'limit', safe_limit
  );
END;
$fn$;

DROP FUNCTION IF EXISTS app.truncate_database_table(uuid, text);

CREATE FUNCTION "app"."truncate_database_table"(p_actor uuid, p_table text, p_cascade boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  rec record;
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
  IF p_table IS NULL OR p_table !~ '^[a-z_][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relname = p_table
      AND c.relkind = 'r'
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(p_cascade, false) THEN
    EXECUTE format('TRUNCATE TABLE app.%I RESTART IDENTITY CASCADE', p_table);
  ELSE
    BEGIN
      EXECUTE format('TRUNCATE TABLE app.%I RESTART IDENTITY', p_table);
    EXCEPTION
      WHEN feature_not_supported THEN
        BEGIN
          EXECUTE format('DELETE FROM app.%I', p_table);
        EXCEPTION
          WHEN foreign_key_violation THEN
            RAISE EXCEPTION 'in_use' USING ERRCODE = '23503';
        END;
        FOR rec IN
          SELECT pg_catalog.pg_get_serial_sequence(format('%I.%I', 'app', p_table), a.attname) AS seq
          FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'app'
            AND c.relname = p_table
            AND a.attnum > 0
            AND NOT a.attisdropped
        LOOP
          IF rec.seq IS NOT NULL THEN
            EXECUTE format('SELECT setval(%L, 1, false)', rec.seq);
          END IF;
        END LOOP;
    END;
  END IF;

  BEGIN
    INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (
      CASE WHEN p_table = 'app_users' THEN NULL ELSE p_actor END,
      'database_table_truncated',
      'database_table',
      pg_catalog.gen_random_uuid(),
      jsonb_build_object('table', p_table, 'actorId', p_actor, 'cascade', COALESCE(p_cascade, false))
    );
  EXCEPTION
    WHEN foreign_key_violation THEN
      INSERT INTO app.audit_events (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (
        NULL,
        'database_table_truncated',
        'database_table',
        pg_catalog.gen_random_uuid(),
        jsonb_build_object('table', p_table, 'actorId', p_actor, 'cascade', true)
      );
  END;

  RETURN jsonb_build_object('name', p_table, 'rowCount', 0, 'cascade', COALESCE(p_cascade, false));
END;
$fn$;

REVOKE ALL ON FUNCTION app.truncate_database_table(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.truncate_database_table(uuid, text, boolean) TO app_runtime;
