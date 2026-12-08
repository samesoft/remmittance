INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('OPERATOR', '/desk/transfers/unpaid')
ON CONFLICT DO NOTHING;
