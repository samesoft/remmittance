-- A blank country is the default checklist for every country.
-- A country row replaces that default. A region row still replaces the country row.
-- A default has no region. Publishing a default does not post money.

ALTER TABLE "app"."agent_requirement_versions"
  ALTER COLUMN "jurisdiction_country" DROP NOT NULL;

ALTER TABLE "app"."agent_requirement_versions"
  DROP CONSTRAINT "agent_requirement_versions_country_shape";

ALTER TABLE "app"."agent_requirement_versions"
  ADD CONSTRAINT "agent_requirement_versions_country_shape"
    CHECK ("jurisdiction_country" IS NULL OR "jurisdiction_country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "agent_requirement_versions_default_has_no_region"
    CHECK ("jurisdiction_country" IS NOT NULL OR "jurisdiction_region" IS NULL);

DROP INDEX "app"."agent_requirement_one_draft";
DROP INDEX "app"."agent_requirement_one_published";

CREATE UNIQUE INDEX "agent_requirement_one_draft"
  ON "app"."agent_requirement_versions" (
    COALESCE(btrim("jurisdiction_country"), ''),
    COALESCE("jurisdiction_region", ''),
    "jurisdiction_basis",
    "entity_type",
    COALESCE("legal_relationship", '')
  )
  WHERE "status" = 'DRAFT';

CREATE UNIQUE INDEX "agent_requirement_one_published"
  ON "app"."agent_requirement_versions" (
    COALESCE(btrim("jurisdiction_country"), ''),
    COALESCE("jurisdiction_region", ''),
    "jurisdiction_basis",
    "entity_type",
    COALESCE("legal_relationship", '')
  )
  WHERE "status" = 'PUBLISHED';

CREATE OR REPLACE FUNCTION "app"."agent_legal_block_expired_transfer"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  blocked boolean;
BEGIN
  IF NEW.status::text IS DISTINCT FROM 'PAYOUT_PENDING' OR OLD.status::text = 'PAYOUT_PENDING' THEN
    RETURN NEW;
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM app.organization_registrations r
    JOIN app.agent_legal_cases c
      ON c.main_agent_id = r.main_agent_id
     AND c.sub_agent_id IS NOT DISTINCT FROM r.sub_agent_id
    JOIN LATERAL (
      SELECT v.id, v.expiry_restriction
      FROM app.agent_requirement_versions v
      WHERE v.status = 'PUBLISHED'
        AND v.jurisdiction_basis = CASE
          WHEN c.approved_legal_relationship = 'BRANCH_OF_MAIN_AGENT' THEN 'OUTLET_OPERATION'
          ELSE 'BUSINESS_REGISTRATION' END
        AND v.entity_type = CASE WHEN r.sub_agent_id IS NULL THEN 'MAIN_AGENT' ELSE 'SUB_AGENT' END
        AND v.legal_relationship IS NOT DISTINCT FROM CASE
          WHEN r.sub_agent_id IS NULL THEN NULL ELSE c.approved_legal_relationship END
        AND (
          (
            btrim(v.jurisdiction_country) = btrim(c.approved_country_code)
            AND (v.jurisdiction_region IS NULL OR v.jurisdiction_region = c.approved_region)
          )
          OR (v.jurisdiction_country IS NULL AND v.jurisdiction_region IS NULL)
        )
      ORDER BY CASE
                 WHEN btrim(v.jurisdiction_country) = btrim(c.approved_country_code)
                  AND v.jurisdiction_region IS NOT DISTINCT FROM c.approved_region
                  AND c.approved_region IS NOT NULL THEN 0
                 WHEN btrim(v.jurisdiction_country) = btrim(c.approved_country_code)
                  AND v.jurisdiction_region IS NULL THEN 1
                 ELSE 2
               END,
               v.version_number DESC
      LIMIT 1
    ) v ON true
    JOIN app.agent_requirement_items i
      ON i.version_id = v.id
     AND i.item_kind = 'REGISTRATION'
     AND i.item_code = r.registration_type
     AND i.requirement = 'REQUIRED'
    WHERE r.main_agent_id = NEW.main_agent_id
      AND v.expiry_restriction = 'BLOCK_NEW_TRANSFERS'
      AND r.lifecycle = 'APPROVED'
      AND r.expires_on IS NOT NULL
      AND r.expires_on < CURRENT_DATE
      AND (
        r.sub_agent_id IS NULL
        OR r.sub_agent_id IN (
          SELECT h.sub_agent_id FROM app.funding_holds h WHERE h.remittance_id = NEW.id
        )
      )
  ) INTO blocked;
  IF blocked THEN
    RAISE EXCEPTION 'agent_permit_expired' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$fn$;
