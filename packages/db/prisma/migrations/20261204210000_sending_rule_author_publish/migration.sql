-- The platform administrator who saved a sending-rule draft may publish it.
-- Publishing still does not post money. A published row stays immutable.

ALTER TABLE "app"."sending_rule_versions"
  DROP CONSTRAINT "sending_rule_versions_published";

ALTER TABLE "app"."sending_rule_versions"
  ADD CONSTRAINT "sending_rule_versions_published"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );
