-- A reading can name where a value came from.
-- The value stays a suggestion until a person confirms it.

ALTER TABLE "app"."intake_extraction_fields"
  DROP CONSTRAINT "intake_extraction_fields_source";

ALTER TABLE "app"."intake_extraction_fields"
  ADD CONSTRAINT "intake_extraction_fields_source"
    CHECK ("source" IN ('ocr', 'manual', 'printed_text', 'passport_mrz', 'licence_barcode'));
