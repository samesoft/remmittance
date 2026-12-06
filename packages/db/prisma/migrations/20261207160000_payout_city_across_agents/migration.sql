-- A branch may open one payout when the transfer id matches and its city and
-- country are the receiver's destination, including when that branch belongs to
-- another main agent. The participation still records the transfer's main agent.

DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT con.conname INTO constraint_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'app'
    AND rel.relname = 'remittance_agent_participations'
    AND con.contype = 'f'
    AND pg_get_constraintdef(con.oid) LIKE '%memberships%';
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE app.remittance_agent_participations DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

ALTER TABLE "app"."remittance_agent_participations"
  ADD CONSTRAINT "remittance_agent_participations_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "app"."memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."remittance_agent_participations"
  ADD CONSTRAINT "remittance_agent_participations_sub_agent_id_fkey"
  FOREIGN KEY ("sub_agent_id") REFERENCES "app"."sub_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION "app"."transfer_payout_membership"(p_actor uuid, p_remit uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  main_id uuid;
  receiver_id uuid;
  dest_city text;
  dest_country text;
  mem_id uuid;
BEGIN
  SELECT main_agent_id,
         receiver_customer_id,
         nullif(btrim(destination_city), ''),
         nullif(upper(btrim(destination_country)), '')
    INTO main_id, receiver_id, dest_city, dest_country
  FROM app.remittances
  WHERE id = p_remit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;

  IF dest_city IS NOT NULL AND dest_country IS NOT NULL THEN
    SELECT m.id INTO mem_id
    FROM app.memberships m
    JOIN app.app_users u ON u.id = m.app_user_id
    JOIN app.main_agents t ON t.id = m.main_agent_id
    JOIN app.sub_agents s ON s.id = m.sub_agent_id AND s.main_agent_id = m.main_agent_id
    WHERE m.app_user_id = p_actor
      AND m.role = 'OPERATOR'
      AND m.deactivated_at IS NULL
      AND u.disabled_at IS NULL
      AND t.deactivated_at IS NULL
      AND s.deactivated_at IS NULL
      AND lower(btrim(s.locality)) = lower(dest_city)
      AND upper(btrim(s.country_code)) = dest_country
    ORDER BY m.id
    LIMIT 1;
    IF mem_id IS NOT NULL THEN
      RETURN mem_id;
    END IF;
  END IF;

  mem_id := app.transfer_serving_membership(p_actor, receiver_id);
  IF NOT EXISTS (
    SELECT 1 FROM app.customer_verification_sessions
    WHERE membership_id = mem_id
      AND main_agent_id = main_id
      AND customer_id = receiver_id
      AND status = 'APPROVED'
    UNION ALL
    SELECT 1
    FROM app.remittance_agent_participations p
    JOIN app.remittances r ON r.id = p.remittance_id AND r.main_agent_id = p.main_agent_id
    WHERE p.membership_id = mem_id
      AND r.main_agent_id = main_id
      AND (
        (p.side = 'SEND' AND r.sender_customer_id = receiver_id)
        OR (p.side = 'PAYOUT' AND r.receiver_customer_id = receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = '02000';
  END IF;
  RETURN mem_id;
END;
$fn$;
