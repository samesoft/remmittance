-- A main agent's quoted local-currency units per 1 USD.
-- The figure is scaled by 1_000_000. It does not post money, change a balance, or create a second currency pool.
-- Sending amounts stay in USD. A United States main agent uses 1.

ALTER TABLE "app"."main_agents"
  ADD COLUMN "exchange_rate_scaled" BIGINT;

ALTER TABLE "app"."main_agents"
  ADD CONSTRAINT "main_agents_exchange_rate_positive"
  CHECK ("exchange_rate_scaled" IS NULL OR "exchange_rate_scaled" > 0);

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('MAIN_AGENT_ADMIN', '/agent/exchange')
ON CONFLICT DO NOTHING;
