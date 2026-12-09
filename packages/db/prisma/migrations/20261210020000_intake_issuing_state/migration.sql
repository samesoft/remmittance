-- A document may name a state, province, or region of issue.
-- The value stays an extraction suggestion. It is not a customer profile field.

ALTER TABLE "app"."intake_extraction_fields"
  DROP CONSTRAINT "intake_extraction_fields_key";

ALTER TABLE "app"."intake_extraction_fields"
  ADD CONSTRAINT "intake_extraction_fields_key"
    CHECK ("field_key" IN (
      'given_names',
      'surname',
      'date_of_birth',
      'document_number',
      'issuing_country',
      'issuing_state',
      'expiry'
    ));
