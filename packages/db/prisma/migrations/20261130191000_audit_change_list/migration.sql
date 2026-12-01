-- A text array concatenated with a bare string is parsed as an array literal.
-- Record each changed field with array_append so activation and profile edits audit.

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
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := array_append(changed, 'code'); END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := array_append(changed, 'name'); END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := array_append(changed, 'legal_name'); END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := array_append(changed, 'trading_name'); END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := array_append(changed, 'registration_number'); END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := array_append(changed, 'email'); END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := array_append(changed, 'phone'); END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := array_append(changed, 'timezone'); END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := array_append(changed, 'address_line1'); END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := array_append(changed, 'address_line2'); END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := array_append(changed, 'locality'); END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := array_append(changed, 'region'); END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := array_append(changed, 'postal_code'); END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := array_append(changed, 'country_code'); END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := array_append(changed, 'status'); END IF;
        IF NEW.platform_company_id IS DISTINCT FROM OLD.platform_company_id THEN changed := array_append(changed, 'platform_company_id'); END IF;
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
        IF NEW.code IS DISTINCT FROM OLD.code THEN changed := array_append(changed, 'code'); END IF;
        IF NEW.name IS DISTINCT FROM OLD.name THEN changed := array_append(changed, 'name'); END IF;
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := array_append(changed, 'legal_name'); END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := array_append(changed, 'email'); END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := array_append(changed, 'phone'); END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := array_append(changed, 'timezone'); END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := array_append(changed, 'address_line1'); END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := array_append(changed, 'address_line2'); END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := array_append(changed, 'locality'); END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := array_append(changed, 'region'); END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := array_append(changed, 'postal_code'); END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := array_append(changed, 'country_code'); END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := array_append(changed, 'status'); END IF;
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

CREATE OR REPLACE FUNCTION "app"."platform_companies_audit"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $fn$
DECLARE
    changed text[] := ARRAY[]::text[];
    action text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN changed := array_append(changed, 'legal_name'); END IF;
        IF NEW.trading_name IS DISTINCT FROM OLD.trading_name THEN changed := array_append(changed, 'trading_name'); END IF;
        IF NEW.registration_number IS DISTINCT FROM OLD.registration_number THEN changed := array_append(changed, 'registration_number'); END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN changed := array_append(changed, 'email'); END IF;
        IF NEW.phone IS DISTINCT FROM OLD.phone THEN changed := array_append(changed, 'phone'); END IF;
        IF NEW.default_currency_code IS DISTINCT FROM OLD.default_currency_code THEN changed := array_append(changed, 'default_currency_code'); END IF;
        IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN changed := array_append(changed, 'timezone'); END IF;
        IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 THEN changed := array_append(changed, 'address_line1'); END IF;
        IF NEW.address_line2 IS DISTINCT FROM OLD.address_line2 THEN changed := array_append(changed, 'address_line2'); END IF;
        IF NEW.locality IS DISTINCT FROM OLD.locality THEN changed := array_append(changed, 'locality'); END IF;
        IF NEW.region IS DISTINCT FROM OLD.region THEN changed := array_append(changed, 'region'); END IF;
        IF NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN changed := array_append(changed, 'postal_code'); END IF;
        IF NEW.country_code IS DISTINCT FROM OLD.country_code THEN changed := array_append(changed, 'country_code'); END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN changed := array_append(changed, 'status'); END IF;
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
