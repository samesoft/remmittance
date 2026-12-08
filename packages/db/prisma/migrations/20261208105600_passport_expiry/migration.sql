-- A passport stores an expiry date. National ID, residence permit, and other
-- documents may omit it.

CREATE FUNCTION "app"."customer_document_require_passport_expiry"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.document_type = 'PASSPORT' AND NEW.expiry_date IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "customer_documents_passport_expiry"
BEFORE INSERT OR UPDATE OF document_type, expiry_date ON "app"."customer_documents"
FOR EACH ROW
EXECUTE FUNCTION "app"."customer_document_require_passport_expiry"();
