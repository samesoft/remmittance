-- An active platform compliance user reviews pending transfers for every company.
-- Platform administrator and platform finance do not receive that queue.
-- The queue still does not include document files.

CREATE OR REPLACE FUNCTION "app"."compliance_reviewer"(p_actor uuid, p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.compliance_review_grants AS grant_row
    JOIN app.app_users AS reviewer ON reviewer.id = grant_row.app_user_id
    WHERE grant_row.app_user_id = p_actor
      AND (p_tenant IS NULL OR grant_row.main_agent_id = p_tenant)
      AND reviewer.disabled_at IS NULL
  )
  OR EXISTS (
    SELECT 1
    FROM app.platform_grants AS grant_row
    JOIN app.app_users AS reviewer ON reviewer.id = grant_row.app_user_id
    WHERE grant_row.app_user_id = p_actor
      AND grant_row.role = 'PLATFORM_COMPLIANCE'
      AND reviewer.disabled_at IS NULL
  )
$$;
