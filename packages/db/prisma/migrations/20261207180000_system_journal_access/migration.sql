DELETE FROM "app"."role_menu_grants"
WHERE "href" = '/desk/transfers/journal';

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES
  ('PLATFORM_ADMIN', '/platform/journal'),
  ('PLATFORM_FINANCE', '/platform/journal')
ON CONFLICT DO NOTHING;
