-- Completed-send attribution for the dashboard. This is not a balance, a cap, or a hold.
-- record_payout remains the success event. A later branch change cascades participation
-- rows; this table keeps the originating branch and sending membership.

CREATE TABLE "app"."completed_send_facts" (
  "audit_event_id" UUID NOT NULL,
  "main_agent_id" UUID NOT NULL,
  "remittance_id" UUID NOT NULL,
  "sub_agent_id" UUID NOT NULL,
  "membership_id" UUID NOT NULL,
  "principal_minor" BIGINT NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "kind" TEXT NOT NULL,
  CONSTRAINT "completed_send_facts_pkey" PRIMARY KEY ("audit_event_id"),
  CONSTRAINT "completed_send_facts_kind" CHECK ("kind" IN ('SEND', 'REVERSAL')),
  CONSTRAINT "completed_send_facts_principal" CHECK ("principal_minor" >= 0)
);

CREATE UNIQUE INDEX "completed_send_facts_remittance_id_kind_key"
  ON "app"."completed_send_facts" ("remittance_id", "kind");

CREATE INDEX "completed_send_facts_main_agent_id_sub_agent_id_kind_idx"
  ON "app"."completed_send_facts" ("main_agent_id", "sub_agent_id", "kind");

CREATE INDEX "completed_send_facts_main_agent_id_membership_id_kind_idx"
  ON "app"."completed_send_facts" ("main_agent_id", "membership_id", "kind");

ALTER TABLE "app"."completed_send_facts"
  ADD CONSTRAINT "completed_send_facts_audit_event_id_fkey"
    FOREIGN KEY ("audit_event_id") REFERENCES "app"."audit_events" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "completed_send_facts_main_agent_id_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "completed_send_facts_remittance_id_fkey"
    FOREIGN KEY ("remittance_id") REFERENCES "app"."remittances" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "completed_send_facts_sub_agent_id_fkey"
    FOREIGN KEY ("sub_agent_id") REFERENCES "app"."sub_agents" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "completed_send_facts_membership_id_fkey"
    FOREIGN KEY ("membership_id") REFERENCES "app"."memberships" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "completed_send_facts_currency_code_fkey"
    FOREIGN KEY ("currency_code") REFERENCES "app"."currencies" ("code")
    ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "app"."completed_send_facts" (
  "audit_event_id", "main_agent_id", "remittance_id", "sub_agent_id", "membership_id",
  "principal_minor", "currency_code", "kind"
)
SELECT DISTINCT ON (r."id")
  e."id", e."main_agent_id", r."id", p."sub_agent_id", p."membership_id",
  r."source_amount_minor", r."currency_code", 'SEND'
FROM "app"."audit_events" e
JOIN "app"."remittances" r
  ON r."id" = e."entity_id" AND r."main_agent_id" = e."main_agent_id"
JOIN "app"."remittance_agent_participations" p
  ON p."remittance_id" = r."id"
 AND p."main_agent_id" = r."main_agent_id"
 AND p."side" = 'SEND'
WHERE e."action" = 'record_payout'
  AND e."entity_type" = 'remittance'
  AND e."main_agent_id" IS NOT NULL
ORDER BY r."id", e."recorded_at";

INSERT INTO "app"."completed_send_facts" (
  "audit_event_id", "main_agent_id", "remittance_id", "sub_agent_id", "membership_id",
  "principal_minor", "currency_code", "kind"
)
SELECT DISTINCT ON (s."remittance_id")
  e."id", e."main_agent_id", s."remittance_id", s."sub_agent_id", s."membership_id",
  s."principal_minor", s."currency_code", 'REVERSAL'
FROM "app"."audit_events" e
JOIN "app"."journal_entries" j
  ON j."id" = e."entity_id"
 AND j."main_agent_id" = e."main_agent_id"
 AND j."kind" = 'REVERSAL'
JOIN "app"."completed_send_facts" s
  ON s."remittance_id" = j."remittance_id" AND s."kind" = 'SEND'
WHERE e."action" = 'reverse_funding'
  AND e."entity_type" = 'journal_entry'
  AND e."main_agent_id" IS NOT NULL
ORDER BY s."remittance_id", e."recorded_at";

CREATE FUNCTION "app"."capture_completed_send_fact"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $fn$
DECLARE
  principal bigint;
  currency char(3);
  branch uuid;
  mem uuid;
  remit uuid;
BEGIN
  IF NEW.action IS NULL OR NEW.action NOT IN ('record_payout', 'reverse_funding') THEN
    RETURN NEW;
  END IF;
  IF current_user = 'app_runtime' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NEW.main_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.action = 'record_payout' AND NEW.entity_type = 'remittance' THEN
    SELECT r.source_amount_minor, r.currency_code, p.sub_agent_id, p.membership_id
      INTO principal, currency, branch, mem
    FROM app.remittances r
    JOIN app.remittance_agent_participations p
      ON p.remittance_id = r.id
     AND p.main_agent_id = r.main_agent_id
     AND p.side = 'SEND'
    WHERE r.id = NEW.entity_id
      AND r.main_agent_id = NEW.main_agent_id;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
    INSERT INTO app.completed_send_facts (
      audit_event_id, main_agent_id, remittance_id, sub_agent_id, membership_id,
      principal_minor, currency_code, kind
    ) VALUES (
      NEW.id, NEW.main_agent_id, NEW.entity_id, branch, mem, principal, currency, 'SEND'
    )
    ON CONFLICT (remittance_id, kind) DO NOTHING;
    RETURN NEW;
  END IF;

  IF NEW.action = 'reverse_funding' AND NEW.entity_type = 'journal_entry' THEN
    SELECT j.remittance_id INTO remit
    FROM app.journal_entries j
    WHERE j.id = NEW.entity_id
      AND j.main_agent_id = NEW.main_agent_id
      AND j.kind = 'REVERSAL';
    IF remit IS NULL THEN
      RETURN NEW;
    END IF;
    SELECT principal_minor, currency_code, sub_agent_id, membership_id
      INTO principal, currency, branch, mem
    FROM app.completed_send_facts
    WHERE remittance_id = remit AND kind = 'SEND';
    IF NOT FOUND THEN
      SELECT r.source_amount_minor, r.currency_code, p.sub_agent_id, p.membership_id
        INTO principal, currency, branch, mem
      FROM app.remittances r
      JOIN app.remittance_agent_participations p
        ON p.remittance_id = r.id
       AND p.main_agent_id = r.main_agent_id
       AND p.side = 'SEND'
      WHERE r.id = remit AND r.main_agent_id = NEW.main_agent_id;
      IF NOT FOUND THEN
        RETURN NEW;
      END IF;
    END IF;
    INSERT INTO app.completed_send_facts (
      audit_event_id, main_agent_id, remittance_id, sub_agent_id, membership_id,
      principal_minor, currency_code, kind
    ) VALUES (
      NEW.id, NEW.main_agent_id, remit, branch, mem, principal, currency, 'REVERSAL'
    )
    ON CONFLICT (remittance_id, kind) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "audit_events_capture_completed_send"
AFTER INSERT ON "app"."audit_events"
FOR EACH ROW
EXECUTE FUNCTION "app"."capture_completed_send_fact"();

REVOKE ALL ON FUNCTION "app"."capture_completed_send_fact"() FROM PUBLIC;
REVOKE ALL ON TABLE "app"."completed_send_facts" FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE ON TABLE "app"."completed_send_facts" FROM app_runtime;
GRANT SELECT ON TABLE "app"."completed_send_facts" TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_usage(uuid, character(3), uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.finance_holds(uuid, character(3), uuid, uuid) TO app_runtime;
