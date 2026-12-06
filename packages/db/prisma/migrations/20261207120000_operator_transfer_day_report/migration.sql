CREATE INDEX "remittance_send_participation_day"
  ON "app"."remittance_agent_participations" ("membership_id", "served_at")
  WHERE "side" = 'SEND'::"app"."participation_side";

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('OPERATOR', '/desk/transfers/report')
ON CONFLICT DO NOTHING;
