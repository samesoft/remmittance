-- The platform finance user who saved a fee or commission draft may publish it.
-- Publishing still records who published it. A published row stays immutable.
-- Publishing does not post money.

ALTER TABLE "app"."fee_default_versions"
  DROP CONSTRAINT "fee_default_versions_published";

ALTER TABLE "app"."fee_default_versions"
  ADD CONSTRAINT "fee_default_versions_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );

ALTER TABLE "app"."fee_corridor_versions"
  DROP CONSTRAINT "fee_corridor_versions_published";

ALTER TABLE "app"."fee_corridor_versions"
  ADD CONSTRAINT "fee_corridor_versions_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );

ALTER TABLE "app"."fee_promotions"
  DROP CONSTRAINT "fee_promotions_published";

ALTER TABLE "app"."fee_promotions"
  ADD CONSTRAINT "fee_promotions_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );

ALTER TABLE "app"."fee_agent_grants"
  DROP CONSTRAINT "fee_agent_grants_published";

ALTER TABLE "app"."fee_agent_grants"
  ADD CONSTRAINT "fee_agent_grants_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );

ALTER TABLE "app"."commission_plan_versions"
  DROP CONSTRAINT "commission_plan_versions_published";

ALTER TABLE "app"."commission_plan_versions"
  ADD CONSTRAINT "commission_plan_versions_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );
