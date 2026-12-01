-- Organization profile, staff access, and invitations.
-- Profile columns on existing main agents and sub-agents stay null.
-- Do not copy name into legal_name. A later backfill must use the real legal details.
-- Status is filled from the existing deactivated_at and disabled_at flags.
-- MAIN_ADMIN, BRANCH_ADMIN, and DOCUMENT_REVIEWER stay valid.
-- A later migrate diff must keep these columns, checks, and triggers.

CREATE TYPE "app"."organization_status" AS ENUM ('DRAFT', 'ACTIVE', 'SUSPENDED');

CREATE TYPE "app"."staff_access_status" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');

CREATE TYPE "app"."invitation_status" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

CREATE TABLE "app"."platform_companies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_name" TEXT NOT NULL,
    "trading_name" TEXT,
    "registration_number" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "default_currency_code" CHAR(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "address_line1" TEXT NOT NULL,
    "address_line2" TEXT,
    "locality" TEXT NOT NULL,
    "region" TEXT,
    "postal_code" TEXT,
    "country_code" CHAR(2) NOT NULL,
    "status" "app"."organization_status" NOT NULL DEFAULT 'ACTIVE',
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "updated_by" UUID,
    "activated_at" TIMESTAMPTZ(6),
    "suspended_at" TIMESTAMPTZ(6),
    "activated_by" UUID,
    "suspended_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_companies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_companies_one_row" UNIQUE ("singleton"),
    CONSTRAINT "platform_companies_singleton_true" CHECK ("singleton"),
    CONSTRAINT "platform_companies_legal_name_present" CHECK (char_length(btrim("legal_name")) BETWEEN 1 AND 200),
    CONSTRAINT "platform_companies_email_shape" CHECK ("email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
    CONSTRAINT "platform_companies_phone_present" CHECK (char_length(btrim("phone")) BETWEEN 1 AND 32),
    CONSTRAINT "platform_companies_timezone_present" CHECK (char_length(btrim("timezone")) BETWEEN 1 AND 64),
    CONSTRAINT "platform_companies_address_present" CHECK (char_length(btrim("address_line1")) BETWEEN 1 AND 200),
    CONSTRAINT "platform_companies_locality_present" CHECK (char_length(btrim("locality")) BETWEEN 1 AND 120),
    CONSTRAINT "platform_companies_country_shape" CHECK ("country_code" ~ '^[A-Z]{2}$')
);

ALTER TABLE "app"."main_agents" ADD COLUMN "platform_company_id" UUID;
ALTER TABLE "app"."main_agents" ADD COLUMN "legal_name" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "trading_name" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "registration_number" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "email" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "phone" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "timezone" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "address_line1" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "address_line2" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "locality" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "region" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "postal_code" TEXT;
ALTER TABLE "app"."main_agents" ADD COLUMN "country_code" CHAR(2);
ALTER TABLE "app"."main_agents" ADD COLUMN "status" "app"."organization_status";
ALTER TABLE "app"."main_agents" ADD COLUMN "created_by" UUID;
ALTER TABLE "app"."main_agents" ADD COLUMN "updated_by" UUID;
ALTER TABLE "app"."main_agents" ADD COLUMN "activated_at" TIMESTAMPTZ(6);
ALTER TABLE "app"."main_agents" ADD COLUMN "suspended_at" TIMESTAMPTZ(6);
ALTER TABLE "app"."main_agents" ADD COLUMN "activated_by" UUID;
ALTER TABLE "app"."main_agents" ADD COLUMN "suspended_by" UUID;

UPDATE "app"."main_agents"
SET "status" = CASE
  WHEN "deactivated_at" IS NULL THEN 'ACTIVE'::"app"."organization_status"
  ELSE 'SUSPENDED'::"app"."organization_status"
END
WHERE "status" IS NULL;

ALTER TABLE "app"."main_agents" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
ALTER TABLE "app"."main_agents" ALTER COLUMN "status" SET NOT NULL;

ALTER TABLE "app"."main_agents"
  ADD CONSTRAINT "main_agents_legal_name_present" CHECK ("legal_name" IS NULL OR char_length(btrim("legal_name")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "main_agents_email_shape" CHECK ("email" IS NULL OR "email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  ADD CONSTRAINT "main_agents_phone_present" CHECK ("phone" IS NULL OR char_length(btrim("phone")) BETWEEN 1 AND 32),
  ADD CONSTRAINT "main_agents_timezone_present" CHECK ("timezone" IS NULL OR char_length(btrim("timezone")) BETWEEN 1 AND 64),
  ADD CONSTRAINT "main_agents_address_present" CHECK ("address_line1" IS NULL OR char_length(btrim("address_line1")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "main_agents_locality_present" CHECK ("locality" IS NULL OR char_length(btrim("locality")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "main_agents_country_shape" CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$');

ALTER TABLE "app"."sub_agents" ADD COLUMN "legal_name" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "email" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "phone" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "timezone" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "address_line1" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "address_line2" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "locality" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "region" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "postal_code" TEXT;
ALTER TABLE "app"."sub_agents" ADD COLUMN "country_code" CHAR(2);
ALTER TABLE "app"."sub_agents" ADD COLUMN "status" "app"."organization_status";
ALTER TABLE "app"."sub_agents" ADD COLUMN "created_by" UUID;
ALTER TABLE "app"."sub_agents" ADD COLUMN "updated_by" UUID;
ALTER TABLE "app"."sub_agents" ADD COLUMN "activated_at" TIMESTAMPTZ(6);
ALTER TABLE "app"."sub_agents" ADD COLUMN "suspended_at" TIMESTAMPTZ(6);
ALTER TABLE "app"."sub_agents" ADD COLUMN "activated_by" UUID;
ALTER TABLE "app"."sub_agents" ADD COLUMN "suspended_by" UUID;

UPDATE "app"."sub_agents"
SET "status" = CASE
  WHEN "deactivated_at" IS NULL THEN 'ACTIVE'::"app"."organization_status"
  ELSE 'SUSPENDED'::"app"."organization_status"
END
WHERE "status" IS NULL;

ALTER TABLE "app"."sub_agents" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
ALTER TABLE "app"."sub_agents" ALTER COLUMN "status" SET NOT NULL;

ALTER TABLE "app"."sub_agents"
  ADD CONSTRAINT "sub_agents_legal_name_present" CHECK ("legal_name" IS NULL OR char_length(btrim("legal_name")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "sub_agents_email_shape" CHECK ("email" IS NULL OR "email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  ADD CONSTRAINT "sub_agents_phone_present" CHECK ("phone" IS NULL OR char_length(btrim("phone")) BETWEEN 1 AND 32),
  ADD CONSTRAINT "sub_agents_timezone_present" CHECK ("timezone" IS NULL OR char_length(btrim("timezone")) BETWEEN 1 AND 64),
  ADD CONSTRAINT "sub_agents_address_present" CHECK ("address_line1" IS NULL OR char_length(btrim("address_line1")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "sub_agents_locality_present" CHECK ("locality" IS NULL OR char_length(btrim("locality")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "sub_agents_country_shape" CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$');

ALTER TABLE "app"."app_users" ADD COLUMN "access_status" "app"."staff_access_status";
ALTER TABLE "app"."app_users" ADD COLUMN "created_by" UUID;
ALTER TABLE "app"."app_users" ADD COLUMN "updated_by" UUID;

UPDATE "app"."app_users"
SET "access_status" = CASE
  WHEN "disabled_at" IS NULL THEN 'ACTIVE'::"app"."staff_access_status"
  ELSE 'DISABLED'::"app"."staff_access_status"
END
WHERE "access_status" IS NULL;

ALTER TABLE "app"."app_users" ALTER COLUMN "access_status" SET DEFAULT 'ACTIVE';
ALTER TABLE "app"."app_users" ALTER COLUMN "access_status" SET NOT NULL;

ALTER TABLE "app"."memberships" ADD COLUMN "access_status" "app"."staff_access_status";
ALTER TABLE "app"."memberships" ADD COLUMN "created_by" UUID;
ALTER TABLE "app"."memberships" ADD COLUMN "updated_by" UUID;

UPDATE "app"."memberships"
SET "access_status" = CASE
  WHEN "deactivated_at" IS NULL THEN 'ACTIVE'::"app"."staff_access_status"
  ELSE 'DISABLED'::"app"."staff_access_status"
END
WHERE "access_status" IS NULL;

ALTER TABLE "app"."memberships" ALTER COLUMN "access_status" SET DEFAULT 'ACTIVE';
ALTER TABLE "app"."memberships" ALTER COLUMN "access_status" SET NOT NULL;

CREATE TABLE "app"."staff_invitations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "membership_role" "app"."membership_role",
    "platform_role" "app"."platform_role",
    "main_agent_id" UUID,
    "sub_agent_id" UUID,
    "status" "app"."invitation_status" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "token_sha256" CHAR(64),
    "invited_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_invitations_email_shape" CHECK ("email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
    CONSTRAINT "staff_invitations_one_role" CHECK (
        ("membership_role" IS NOT NULL AND "platform_role" IS NULL)
        OR ("membership_role" IS NULL AND "platform_role" IS NOT NULL)
    ),
    CONSTRAINT "staff_invitations_scope" CHECK (
        (
            "platform_role" IS NOT NULL
            AND "main_agent_id" IS NULL
            AND "sub_agent_id" IS NULL
        )
        OR (
            "membership_role" IN ('MAIN_ADMIN', 'MAIN_AGENT_ADMIN')
            AND "main_agent_id" IS NOT NULL
            AND "sub_agent_id" IS NULL
        )
        OR (
            "membership_role" IN ('BRANCH_ADMIN', 'SUB_AGENT_ADMIN', 'OPERATOR', 'DOCUMENT_REVIEWER')
            AND "main_agent_id" IS NOT NULL
            AND "sub_agent_id" IS NOT NULL
        )
    ),
    CONSTRAINT "staff_invitations_accepted" CHECK (
        ("status" = 'ACCEPTED' AND "accepted_at" IS NOT NULL)
        OR ("status" <> 'ACCEPTED' AND "accepted_at" IS NULL)
    ),
    CONSTRAINT "staff_invitations_expiry" CHECK ("expires_at" > "created_at"),
    CONSTRAINT "staff_invitations_token_hash" CHECK (
        "token_sha256" IS NULL OR "token_sha256" ~ '^[0-9a-f]{64}$'
    )
);

CREATE UNIQUE INDEX "staff_invitations_one_pending_membership"
    ON "app"."staff_invitations" (
        lower("email"),
        "membership_role",
        "main_agent_id",
        coalesce("sub_agent_id", '00000000-0000-0000-0000-000000000000'::uuid)
    )
    WHERE "status" = 'PENDING' AND "membership_role" IS NOT NULL;

CREATE UNIQUE INDEX "staff_invitations_one_pending_platform"
    ON "app"."staff_invitations" (lower("email"), "platform_role")
    WHERE "status" = 'PENDING' AND "platform_role" IS NOT NULL;

ALTER TABLE "app"."platform_companies"
    ADD CONSTRAINT "platform_companies_default_currency_code_fkey"
    FOREIGN KEY ("default_currency_code") REFERENCES "app"."currencies"("code")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."platform_companies"
    ADD CONSTRAINT "platform_companies_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."platform_companies"
    ADD CONSTRAINT "platform_companies_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."platform_companies"
    ADD CONSTRAINT "platform_companies_activated_by_fkey"
    FOREIGN KEY ("activated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."platform_companies"
    ADD CONSTRAINT "platform_companies_suspended_by_fkey"
    FOREIGN KEY ("suspended_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."main_agents"
    ADD CONSTRAINT "main_agents_platform_company_id_fkey"
    FOREIGN KEY ("platform_company_id") REFERENCES "app"."platform_companies"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."main_agents"
    ADD CONSTRAINT "main_agents_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."main_agents"
    ADD CONSTRAINT "main_agents_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."main_agents"
    ADD CONSTRAINT "main_agents_activated_by_fkey"
    FOREIGN KEY ("activated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."main_agents"
    ADD CONSTRAINT "main_agents_suspended_by_fkey"
    FOREIGN KEY ("suspended_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."sub_agents"
    ADD CONSTRAINT "sub_agents_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."sub_agents"
    ADD CONSTRAINT "sub_agents_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."sub_agents"
    ADD CONSTRAINT "sub_agents_activated_by_fkey"
    FOREIGN KEY ("activated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."sub_agents"
    ADD CONSTRAINT "sub_agents_suspended_by_fkey"
    FOREIGN KEY ("suspended_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."app_users"
    ADD CONSTRAINT "app_users_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."app_users"
    ADD CONSTRAINT "app_users_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."memberships"
    ADD CONSTRAINT "memberships_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."memberships"
    ADD CONSTRAINT "memberships_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "app"."app_users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_main_agent_id_fkey"
    FOREIGN KEY ("main_agent_id") REFERENCES "app"."main_agents"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_sub_agent_id_main_agent_id_fkey"
    FOREIGN KEY ("sub_agent_id", "main_agent_id") REFERENCES "app"."sub_agents"("id", "main_agent_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "app"."staff_invitations"
    ADD CONSTRAINT "staff_invitations_invited_by_fkey"
    FOREIGN KEY ("invited_by") REFERENCES "app"."app_users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "app"."main_agent_before_write"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
       AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
        IF NEW.deactivated_at IS NULL THEN
            NEW.status := 'ACTIVE';
        ELSE
            NEW.status := 'SUSPENDED';
        END IF;
    ELSIF NEW.status = 'ACTIVE' THEN
        NEW.deactivated_at := NULL;
    ELSIF NEW.deactivated_at IS NULL THEN
        NEW.deactivated_at := CURRENT_TIMESTAMP;
    END IF;

    IF NEW.status = 'ACTIVE' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'ACTIVE') THEN
        IF NEW.activated_at IS NULL THEN
            NEW.activated_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.activated_by IS NULL THEN
            NEW.activated_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;

    IF NEW.status = 'SUSPENDED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'SUSPENDED') THEN
        IF NEW.suspended_at IS NULL THEN
            NEW.suspended_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.suspended_by IS NULL THEN
            NEW.suspended_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE FUNCTION "app"."sub_agent_before_write"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.main_agent_id IS DISTINCT FROM OLD.main_agent_id THEN
        RAISE EXCEPTION 'a sub-agent cannot move to another main agent'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE'
       AND NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
       AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
        IF NEW.deactivated_at IS NULL THEN
            NEW.status := 'ACTIVE';
        ELSE
            NEW.status := 'SUSPENDED';
        END IF;
    ELSIF NEW.status = 'ACTIVE' THEN
        NEW.deactivated_at := NULL;
    ELSIF NEW.deactivated_at IS NULL THEN
        NEW.deactivated_at := CURRENT_TIMESTAMP;
    END IF;

    IF NEW.status = 'ACTIVE' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'ACTIVE') THEN
        IF NEW.activated_at IS NULL THEN
            NEW.activated_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.activated_by IS NULL THEN
            NEW.activated_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;

    IF NEW.status = 'SUSPENDED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'SUSPENDED') THEN
        IF NEW.suspended_at IS NULL THEN
            NEW.suspended_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.suspended_by IS NULL THEN
            NEW.suspended_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "main_agents_before_write"
BEFORE INSERT OR UPDATE ON "app"."main_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."main_agent_before_write"();

CREATE TRIGGER "sub_agents_before_write"
BEFORE INSERT OR UPDATE ON "app"."sub_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."sub_agent_before_write"();

CREATE FUNCTION "app"."staff_before_write"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
    inactive_at timestamptz;
    previous_inactive timestamptz;
BEGIN
    IF TG_TABLE_NAME = 'app_users' THEN
        inactive_at := NEW.disabled_at;
        IF TG_OP = 'UPDATE' THEN
            previous_inactive := OLD.disabled_at;
        END IF;
    ELSE
        inactive_at := NEW.deactivated_at;
        IF TG_OP = 'UPDATE' THEN
            previous_inactive := OLD.deactivated_at;
        END IF;
    END IF;

    IF TG_OP = 'UPDATE'
       AND inactive_at IS DISTINCT FROM previous_inactive
       AND NEW.access_status IS NOT DISTINCT FROM OLD.access_status THEN
        IF inactive_at IS NULL THEN
            NEW.access_status := 'ACTIVE';
        ELSE
            NEW.access_status := 'DISABLED';
        END IF;
    ELSIF NEW.access_status = 'ACTIVE' THEN
        inactive_at := NULL;
    ELSIF inactive_at IS NULL THEN
        inactive_at := CURRENT_TIMESTAMP;
    END IF;

    IF TG_TABLE_NAME = 'app_users' THEN
        NEW.disabled_at := inactive_at;
    ELSE
        NEW.deactivated_at := inactive_at;
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "app_users_before_write"
BEFORE INSERT OR UPDATE ON "app"."app_users"
FOR EACH ROW
EXECUTE FUNCTION "app"."staff_before_write"();

CREATE TRIGGER "memberships_before_write"
BEFORE INSERT OR UPDATE ON "app"."memberships"
FOR EACH ROW
EXECUTE FUNCTION "app"."staff_before_write"();

CREATE FUNCTION "app"."audit_organization_event"(
    p_main uuid,
    p_actor uuid,
    p_action text,
    p_entity_type text,
    p_entity uuid,
    p_metadata jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
BEGIN
    INSERT INTO app.audit_events (
        main_agent_id, actor_user_id, action, entity_type, entity_id, metadata
    ) VALUES (
        p_main,
        p_actor,
        p_action,
        p_entity_type,
        p_entity,
        COALESCE(p_metadata, '{}'::jsonb)
            - 'token'
            - 'token_sha256'
            - 'password'
            - 'access_token'
    );
END;
$fn$;

CREATE FUNCTION "app"."main_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || 'code'; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || 'name'; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || 'legal_name'; END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := changed || 'trading_name'; END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := changed || 'registration_number'; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || 'email'; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || 'timezone'; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || 'address_line1'; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || 'address_line2'; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || 'locality'; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || 'region'; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || 'postal_code'; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || 'country_code'; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'; END IF;
        IF NEW.platform_company_id IS DISTINCT FROM OLD.platform_company_id THEN changed := changed || 'platform_company_id'; END IF;
        IF coalesce(array_length(changed, 1), 0) = 0 THEN
            RETURN NEW;
        END IF;
        action := 'main_agent.updated';
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'SUSPENDED' THEN
            action := 'main_agent.suspended';
        ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACTIVE' THEN
            action := 'main_agent.activated';
        END IF;
    ELSE
        action := 'main_agent.created';
    END IF;

    PERFORM app.audit_organization_event(
        NEW.id,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'main_agent',
        NEW.id,
        jsonb_build_object('status', NEW.status, 'changed', to_jsonb(changed))
    );
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "main_agents_audit"
AFTER INSERT OR UPDATE ON "app"."main_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."main_agents_audit"();

CREATE FUNCTION "app"."sub_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || 'code'; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || 'name'; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || 'legal_name'; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || 'email'; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || 'timezone'; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || 'address_line1'; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || 'address_line2'; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || 'locality'; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || 'region'; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || 'postal_code'; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || 'country_code'; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'; END IF;
        IF coalesce(array_length(changed, 1), 0) = 0 THEN
            RETURN NEW;
        END IF;
        action := 'sub_agent.updated';
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'SUSPENDED' THEN
            action := 'sub_agent.suspended';
        ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACTIVE' THEN
            action := 'sub_agent.activated';
        END IF;
    ELSE
        action := 'sub_agent.created';
    END IF;

    PERFORM app.audit_organization_event(
        NEW.main_agent_id,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'sub_agent',
        NEW.id,
        jsonb_build_object('status', NEW.status, 'changed', to_jsonb(changed))
    );
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "sub_agents_audit"
AFTER INSERT OR UPDATE ON "app"."sub_agents"
FOR EACH ROW
EXECUTE FUNCTION "app"."sub_agents_audit"();

CREATE FUNCTION "app"."platform_companies_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || 'legal_name'; END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := changed || 'trading_name'; END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := changed || 'registration_number'; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || 'email'; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || 'phone'; END IF;
        IF NEW.default_currency_code IS DISTINCT FROM OLD.default_currency_code THEN changed := changed || 'default_currency_code'; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || 'timezone'; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || 'address_line1'; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || 'address_line2'; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || 'locality'; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || 'region'; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || 'postal_code'; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || 'country_code'; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || 'status'; END IF;
        IF coalesce(array_length(changed, 1), 0) = 0 THEN
            RETURN NEW;
        END IF;
        action := 'platform_company.updated';
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'SUSPENDED' THEN
            action := 'platform_company.suspended';
        ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'ACTIVE' THEN
            action := 'platform_company.activated';
        END IF;
    ELSE
        action := 'platform_company.created';
    END IF;

    PERFORM app.audit_organization_event(
        NULL,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'platform_company',
        NEW.id,
        jsonb_build_object('status', NEW.status, 'changed', to_jsonb(changed))
    );
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "platform_companies_audit"
AFTER INSERT OR UPDATE ON "app"."platform_companies"
FOR EACH ROW
EXECUTE FUNCTION "app"."platform_companies_audit"();

CREATE FUNCTION "app"."app_users_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    action text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        action := 'app_user.created';
    ELSIF NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'DISABLED' THEN
        action := 'app_user.disabled';
    ELSIF NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'ACTIVE' THEN
        action := 'app_user.activated';
    ELSIF NEW.display_name IS DISTINCT FROM OLD.display_name OR NEW.access_status IS DISTINCT FROM OLD.access_status THEN
        action := 'app_user.updated';
    ELSE
        RETURN NEW;
    END IF;

    PERFORM app.audit_organization_event(
        NULL,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'app_users',
        NEW.id,
        jsonb_build_object('access_status', NEW.access_status)
    );
    RETURN NEW;
END;
$fn$;

CREATE FUNCTION "app"."memberships_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    action text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        action := 'membership.created';
    ELSIF NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'DISABLED' THEN
        action := 'membership.disabled';
    ELSIF NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'ACTIVE' THEN
        action := 'membership.activated';
    ELSIF NEW.role IS DISTINCT FROM OLD.role OR NEW.access_status IS DISTINCT FROM OLD.access_status THEN
        action := 'membership.updated';
    ELSE
        RETURN NEW;
    END IF;

    PERFORM app.audit_organization_event(
        NEW.main_agent_id,
        COALESCE(NEW.updated_by, NEW.created_by),
        action,
        'memberships',
        NEW.id,
        jsonb_build_object('access_status', NEW.access_status, 'role', NEW.role)
    );
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "app_users_audit"
AFTER INSERT OR UPDATE ON "app"."app_users"
FOR EACH ROW
EXECUTE FUNCTION "app"."app_users_audit"();

CREATE TRIGGER "memberships_audit"
AFTER INSERT OR UPDATE ON "app"."memberships"
FOR EACH ROW
EXECUTE FUNCTION "app"."memberships_audit"();

CREATE FUNCTION "app"."staff_invitations_audit"() RETURNS trigger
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
    ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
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
            'role', role_name,
            'status', NEW.status,
            'expires_at', NEW.expires_at
        )
    );
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "staff_invitations_audit"
AFTER INSERT OR UPDATE ON "app"."staff_invitations"
FOR EACH ROW
EXECUTE FUNCTION "app"."staff_invitations_audit"();

CREATE FUNCTION "app"."platform_company_before_write"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
    IF NEW.status = 'ACTIVE' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'ACTIVE') THEN
        IF NEW.activated_at IS NULL THEN
            NEW.activated_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.activated_by IS NULL THEN
            NEW.activated_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;
    IF NEW.status = 'SUSPENDED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'SUSPENDED') THEN
        IF NEW.suspended_at IS NULL THEN
            NEW.suspended_at := CURRENT_TIMESTAMP;
        END IF;
        IF NEW.suspended_by IS NULL THEN
            NEW.suspended_by := COALESCE(NEW.updated_by, NEW.created_by);
        END IF;
    END IF;
    RETURN NEW;
END;
$fn$;

CREATE TRIGGER "platform_companies_before_write"
BEFORE INSERT OR UPDATE ON "app"."platform_companies"
FOR EACH ROW
EXECUTE FUNCTION "app"."platform_company_before_write"();

GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."platform_companies" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."staff_invitations" TO app_runtime;

REVOKE ALL ON FUNCTION "app"."main_agent_before_write"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agent_before_write"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."staff_before_write"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."platform_company_before_write"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."audit_organization_event"(uuid, uuid, text, text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."main_agents_audit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."sub_agents_audit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."platform_companies_audit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."app_users_audit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."memberships_audit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "app"."staff_invitations_audit"() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION "app"."main_agent_before_write"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agent_before_write"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."staff_before_write"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."platform_company_before_write"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."audit_organization_event"(uuid, uuid, text, text, uuid, jsonb) TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."main_agents_audit"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."sub_agents_audit"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."platform_companies_audit"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."app_users_audit"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."memberships_audit"() TO app_runtime;
GRANT EXECUTE ON FUNCTION "app"."staff_invitations_audit"() TO app_runtime;
