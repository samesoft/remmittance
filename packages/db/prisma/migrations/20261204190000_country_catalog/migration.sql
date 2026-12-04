-- Countries the platform has chosen to use. Forms load this table.
-- Adding or removing a row does not post money or change an existing record.

CREATE TABLE "app"."country_catalog" (
  "code" CHAR(2) NOT NULL,
  "name" TEXT NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "country_catalog_pkey" PRIMARY KEY ("code"),
  CONSTRAINT "country_catalog_code" CHECK ("code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "country_catalog_name" CHECK (char_length(btrim("name")) BETWEEN 1 AND 80)
);

GRANT SELECT, INSERT, DELETE ON TABLE "app"."country_catalog" TO app_runtime;

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_ADMIN', '/platform/settings/countries')
ON CONFLICT DO NOTHING;
