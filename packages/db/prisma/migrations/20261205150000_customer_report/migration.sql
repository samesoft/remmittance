CREATE INDEX "customers_family_name_list"
  ON "app"."customers" (lower("family_name") text_pattern_ops, lower("given_name"), "id");

CREATE INDEX "customers_given_name_list"
  ON "app"."customers" (lower("given_name") text_pattern_ops, lower("family_name"), "id");

CREATE INDEX "customers_country_name_list"
  ON "app"."customers" ("residence_country", lower("family_name"), lower("given_name"), "id");

CREATE INDEX "customer_mobile_active_e164"
  ON "app"."customer_mobile_assignments" ("e164" text_pattern_ops)
  WHERE "ended_at" IS NULL AND "is_active_contact";

INSERT INTO "app"."role_menu_grants" ("role", "href")
VALUES ('PLATFORM_ADMIN', '/platform/customers')
ON CONFLICT DO NOTHING;
