-- The platform admin who wrote an agent requirement may publish it.
-- The person who maintains a legal profile may approve the submission they sent.
-- Publishing a requirement does not post money. Approving a profile does not create funding.

ALTER TABLE "app"."agent_requirement_versions"
  DROP CONSTRAINT "agent_requirement_versions_published_shape";

ALTER TABLE "app"."agent_requirement_versions"
  ADD CONSTRAINT "agent_requirement_versions_published_shape"
    CHECK (
      "status" <> 'PUBLISHED'
      OR ("published_by" IS NOT NULL AND "published_at" IS NOT NULL)
    );

ALTER TABLE "app"."agent_legal_cases"
  DROP CONSTRAINT "agent_legal_cases_reviewer";
