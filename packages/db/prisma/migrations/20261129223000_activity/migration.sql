-- Activity flags used by authentication. Null means the row is active.
-- A later migrate diff must keep these columns.

ALTER TABLE "app"."main_agents" ADD COLUMN "deactivated_at" TIMESTAMPTZ(6);

ALTER TABLE "app"."sub_agents" ADD COLUMN "deactivated_at" TIMESTAMPTZ(6);

ALTER TABLE "app"."app_users" ADD COLUMN "disabled_at" TIMESTAMPTZ(6);

ALTER TABLE "app"."memberships" ADD COLUMN "deactivated_at" TIMESTAMPTZ(6);
