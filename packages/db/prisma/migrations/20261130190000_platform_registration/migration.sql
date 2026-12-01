-- Registration idempotency and invitation delivery state.
-- A later migrate diff must keep these columns.

ALTER TABLE "app"."main_agents" ADD COLUMN "registration_key" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "registration_hash" TEXT;

CREATE UNIQUE INDEX "main_agents_registration_key_key"
    ON "app"."main_agents" ("registration_key");

ALTER TABLE "app"."staff_invitations" ADD COLUMN "delivery_status" TEXT;
UPDATE "app"."staff_invitations" SET "delivery_status" = 'PENDING' WHERE "delivery_status" IS NULL;
ALTER TABLE "app"."staff_invitations" ALTER COLUMN "delivery_status" SET DEFAULT 'PENDING';
ALTER TABLE "app"."staff_invitations" ALTER COLUMN "delivery_status" SET NOT NULL;
ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_delivery_status"
    CHECK ("delivery_status" IN ('PENDING', 'SENT', 'FAILED'));

ALTER TABLE "app"."staff_invitations" ADD COLUMN "invitee_name" TEXT;
ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_invitee_name"
    CHECK ("invitee_name" IS NULL OR char_length(btrim("invitee_name")) BETWEEN 1 AND 200);

CREATE OR REPLACE FUNCTION "app"."staff_invitations_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    action text;
    role_name text;
BEGIN
    role_name := COALESCE(NEW.membership_role::text, NEW.platform_role::text);
    IF TG_OP = 'INSERT' THEN
        action := 'invitation.created';
    ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACCEPTED' THEN
        action := 'invitation.accepted';
    ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'REVOKED' THEN
        action := 'invitation.revoked';
    ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'EXPIRED' THEN
        action := 'invitation.expired';
    ELSIF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.token_sha256 IS DISTINCT FROM OLD.token_sha256
       OR NEW.delivery_status IS DISTINCT FROM OLD.delivery_status THEN
        action := 'invitation.updated';
    ELSE
        RETURN NEW;
    END IF;

    PERFORM app.audit_organization_event(
        NEW.main_agent_id,
        NEW.invited_by,
        action,
        'staff_invitation',
        NEW.id,
        jsonb_build_object(
            'email', NEW.email,
            'invitee_name', NEW.invitee_name,
            'role', role_name,
            'status', NEW.status,
            'delivery_status', NEW.delivery_status,
            'expires_at', NEW.expires_at
        )
    );
    RETURN NEW;
END;
$fn$;
