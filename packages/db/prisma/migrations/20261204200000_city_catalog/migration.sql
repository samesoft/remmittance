-- Cities belong to a country in the country table. The timezone is chosen when the city is added.
-- Adding or removing a city does not post money or change a saved sending rule.

CREATE TABLE "app"."city_catalog" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "country_code" CHAR(2) NOT NULL,
  "name" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "city_catalog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "city_catalog_country" FOREIGN KEY ("country_code") REFERENCES "app"."country_catalog" ("code"),
  CONSTRAINT "city_catalog_name" CHECK (char_length(btrim("name")) BETWEEN 1 AND 80),
  CONSTRAINT "city_catalog_timezone" CHECK (char_length(btrim("timezone")) BETWEEN 1 AND 64)
);

CREATE UNIQUE INDEX "city_catalog_country_name"
  ON "app"."city_catalog" ("country_code", lower(btrim("name")));

GRANT SELECT, INSERT, DELETE ON TABLE "app"."city_catalog" TO app_runtime;

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_ADMIN', '/platform/settings/cities')
ON CONFLICT DO NOTHING;
