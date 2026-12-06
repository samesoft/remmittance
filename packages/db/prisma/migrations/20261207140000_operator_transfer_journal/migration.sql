CREATE INDEX "journal_entries_remittance_posted"
  ON "app"."journal_entries" ("main_agent_id", "posted_at")
  WHERE "remittance_id" IS NOT NULL;

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('OPERATOR', '/desk/transfers/journal')
ON CONFLICT DO NOTHING;
