-- Branch registration idempotency and the user who accepted an invitation.
-- A later migrate diff must keep these columns.

ALTER TABLE "app"."sub_agents" ADD COLUMN "registration_key" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "registration_hash" TEXT;

CREATE UNIQUE INDEX "sub_agents_registration_key_key"
    ON "app"."sub_agents" ("registration_key");

ALTER TABLE "app"."staff_invitations" ADD COLUMN "idempotency_key" TEXT;
ALTER TABLE "app"."staff_invitations" ADD COLUMN "accepted_app_user_id" UUID;

CREATE UNIQUE INDEX "staff_invitations_idempotency_key_key"
    ON "app"."staff_invitations" ("idempotency_key");

ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_accepted_app_user_id_fkey"
    FOREIGN KEY ("accepted_app_user_id") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
