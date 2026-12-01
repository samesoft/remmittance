-- Intake capture stays in the private quarantine pipeline.
-- Extracted suggestions are not customer values.

ALTER TABLE "app"."customer_form_document_requirements"
  ADD COLUMN "sides" TEXT NOT NULL DEFAULT 'FRONT',
  ADD CONSTRAINT "customer_form_document_sides"
    CHECK ("sides" IN ('FRONT', 'FRONT_AND_BACK'));

ALTER TABLE "app"."customer_intake_sessions"
  ADD COLUMN "needs_operator_review" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "app"."intake_document_captures" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "intake_session_id" UUID NOT NULL,
  "document_type" TEXT NOT NULL,
  "side" TEXT NOT NULL,
  "object_key" CHAR(32) NOT NULL,
  "content_type" TEXT NOT NULL,
  "byte_size" BIGINT NOT NULL,
  "sha256" CHAR(64),
  "scan_status" TEXT NOT NULL,
  "quality" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "intake_document_captures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "intake_document_captures_side" CHECK ("side" IN ('FRONT', 'BACK')),
  CONSTRAINT "intake_document_captures_scan" CHECK ("scan_status" IN ('PENDING', 'CLEAN', 'REJECTED')),
  CONSTRAINT "intake_document_captures_quality"
    CHECK ("quality" IN ('PENDING', 'ACCEPTED', 'BLURRY', 'UNSUPPORTED', 'FAILED')),
  CONSTRAINT "intake_document_captures_type"
    CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
  CONSTRAINT "intake_document_captures_size" CHECK ("byte_size" > 0 AND "byte_size" <= 10485760),
  CONSTRAINT "intake_document_captures_key" CHECK ("object_key" ~ '^[0-9a-f]{32}$')
);

CREATE UNIQUE INDEX "intake_document_captures_slot"
  ON "app"."intake_document_captures" ("intake_session_id", "document_type", "side");

ALTER TABLE "app"."intake_document_captures"
  ADD CONSTRAINT "intake_document_captures_session_fkey"
    FOREIGN KEY ("intake_session_id")
    REFERENCES "app"."customer_intake_sessions" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "app"."intake_extraction_fields" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "intake_session_id" UUID NOT NULL,
  "field_key" TEXT NOT NULL,
  "suggested_value" TEXT,
  "confidence" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "corrected" BOOLEAN NOT NULL DEFAULT false,
  "confirmed_value" TEXT,
  CONSTRAINT "intake_extraction_fields_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "intake_extraction_fields_key"
    CHECK ("field_key" IN ('given_names', 'surname', 'date_of_birth', 'document_number', 'issuing_country', 'expiry')),
  CONSTRAINT "intake_extraction_fields_confidence"
    CHECK ("confidence" IN ('high', 'low', 'missing', 'ambiguous')),
  CONSTRAINT "intake_extraction_fields_source" CHECK ("source" IN ('ocr', 'manual')),
  CONSTRAINT "intake_extraction_fields_ambiguous_date"
    CHECK ("field_key" <> 'date_of_birth' OR "confidence" <> 'ambiguous' OR "suggested_value" IS NULL)
);

CREATE UNIQUE INDEX "intake_extraction_fields_slot"
  ON "app"."intake_extraction_fields" ("intake_session_id", "field_key");

ALTER TABLE "app"."intake_extraction_fields"
  ADD CONSTRAINT "intake_extraction_fields_session_fkey"
    FOREIGN KEY ("intake_session_id")
    REFERENCES "app"."customer_intake_sessions" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."intake_document_captures" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."intake_extraction_fields" TO app_runtime;
