-- Name changed legal fields with an explicit text array. A bare string is not an array literal.

CREATE OR REPLACE FUNCTION "app"."main_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || ARRAY['code']; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || ARRAY['name']; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || ARRAY['legal_name']; END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := changed || ARRAY['trading_name']; END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := changed || ARRAY['registration_number']; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || ARRAY['email']; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || ARRAY['phone']; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || ARRAY['timezone']; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || ARRAY['address_line1']; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || ARRAY['address_line2']; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || ARRAY['locality']; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || ARRAY['region']; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || ARRAY['postal_code']; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || ARRAY['country_code']; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || ARRAY['status']; END IF;
        IF NEW.platform_company_id IS DISTINCT FROM OLD.platform_company_id THEN changed := changed || ARRAY['platform_company_id']; END IF;
        IF NEW.legal_setup_status IS DISTINCT FROM OLD.legal_setup_status THEN changed := changed || ARRAY['legal_setup_status']; END IF;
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

CREATE OR REPLACE FUNCTION "app"."sub_agents_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := changed || ARRAY['code']; END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := changed || ARRAY['name']; END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := changed || ARRAY['legal_name']; END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := changed || ARRAY['email']; END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := changed || ARRAY['phone']; END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := changed || ARRAY['timezone']; END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := changed || ARRAY['address_line1']; END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := changed || ARRAY['address_line2']; END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := changed || ARRAY['locality']; END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := changed || ARRAY['region']; END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := changed || ARRAY['postal_code']; END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := changed || ARRAY['country_code']; END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := changed || ARRAY['status']; END IF;
        IF NEW.legal_relationship IS DISTINCT FROM OLD.legal_relationship THEN changed := changed || ARRAY['legal_relationship']; END IF;
        IF NEW.legal_setup_status IS DISTINCT FROM OLD.legal_setup_status THEN changed := changed || ARRAY['legal_setup_status']; END IF;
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
