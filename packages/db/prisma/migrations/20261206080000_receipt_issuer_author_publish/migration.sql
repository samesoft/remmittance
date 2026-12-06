-- The platform admin who saved a receipt issuer draft may publish it.
-- An operator still cannot draft or publish one. Publishing does not post money.

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.issuer_sub_agent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.sub_agents
    WHERE id = NEW.issuer_sub_agent_id AND main_agent_id = NEW.main_agent_id
  ) THEN
    RAISE EXCEPTION 'invalid_issuer' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = 'PUBLISHED' AND (NEW.published_by IS NULL OR NEW.published_at IS NULL) THEN
    RAISE EXCEPTION 'author_cannot_publish' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'DRAFT' THEN
    IF OLD.status = 'PUBLISHED'
       AND NEW.status = 'RETIRED'
       AND NEW.main_agent_id IS NOT DISTINCT FROM OLD.main_agent_id
       AND NEW.outlet_sub_agent_id IS NOT DISTINCT FROM OLD.outlet_sub_agent_id
       AND NEW.receipt_type IS NOT DISTINCT FROM OLD.receipt_type
       AND NEW.issuer_sub_agent_id IS NOT DISTINCT FROM OLD.issuer_sub_agent_id
       AND NEW.version_number IS NOT DISTINCT FROM OLD.version_number
       AND NEW.show_legal_name IS NOT DISTINCT FROM OLD.show_legal_name
       AND NEW.show_trading_name IS NOT DISTINCT FROM OLD.show_trading_name
       AND NEW.show_issuer_address IS NOT DISTINCT FROM OLD.show_issuer_address
       AND NEW.show_outlet_name IS NOT DISTINCT FROM OLD.show_outlet_name
       AND NEW.show_outlet_address IS NOT DISTINCT FROM OLD.show_outlet_address
       AND NEW.registration_codes IS NOT DISTINCT FROM OLD.registration_codes
       AND NEW.notice IS NOT DISTINCT FROM OLD.notice
       AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'conflict' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "app"."receipt_issuer_publish"(p_actor uuid, p_version uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  v app.receipt_issuer_versions%ROWTYPE;
BEGIN
  PERFORM app.receipt_require_platform_admin(p_actor);
  SELECT * INTO v FROM app.receipt_issuer_versions WHERE id = p_version FOR UPDATE;
  IF NOT FOUND OR v.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  UPDATE app.receipt_issuer_versions
  SET status = 'RETIRED'
  WHERE outlet_sub_agent_id IS NOT DISTINCT FROM v.outlet_sub_agent_id
    AND receipt_type = v.receipt_type
    AND status = 'PUBLISHED';
  UPDATE app.receipt_issuer_versions
  SET status = 'PUBLISHED', published_by = p_actor, published_at = clock_timestamp()
  WHERE id = p_version;
  RETURN app.receipt_issuer_list(p_actor, v.outlet_sub_agent_id);
END;
$fn$;
