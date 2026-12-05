-- A transfer keeps the receiver country and city chosen for that send.

ALTER TABLE "app"."remittances"
  ADD COLUMN "destination_country" CHAR(2),
  ADD COLUMN "destination_city" TEXT;

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_destination_country"
  CHECK ("destination_country" IS NULL OR "destination_country" ~ '^[A-Z]{2}$');

ALTER TABLE "app"."remittances"
  ADD CONSTRAINT "remittances_destination_city"
  CHECK ("destination_city" IS NULL OR char_length(btrim("destination_city")) BETWEEN 1 AND 80);

CREATE OR REPLACE FUNCTION "app"."reject_transfer_term_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.source_amount_minor IS DISTINCT FROM OLD.source_amount_minor
     OR NEW.fee_minor IS DISTINCT FROM OLD.fee_minor
     OR NEW.total_debit_minor IS DISTINCT FROM OLD.total_debit_minor
     OR NEW.sender_customer_id IS DISTINCT FROM OLD.sender_customer_id
     OR NEW.receiver_customer_id IS DISTINCT FROM OLD.receiver_customer_id
     OR NEW.sender_given_name IS DISTINCT FROM OLD.sender_given_name
     OR NEW.sender_family_name IS DISTINCT FROM OLD.sender_family_name
     OR NEW.receiver_given_name IS DISTINCT FROM OLD.receiver_given_name
     OR NEW.receiver_family_name IS DISTINCT FROM OLD.receiver_family_name
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.destination_country IS DISTINCT FROM OLD.destination_country
     OR NEW.destination_city IS DISTINCT FROM OLD.destination_city THEN
    IF current_setting('remit.transfer_terms', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
