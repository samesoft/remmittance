INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('OPERATOR', '/desk/payout')
ON CONFLICT DO NOTHING;
