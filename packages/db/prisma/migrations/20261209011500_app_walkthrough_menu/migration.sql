INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_ADMIN', '/platform/walkthrough')
ON CONFLICT DO NOTHING;
