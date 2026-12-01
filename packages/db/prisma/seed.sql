-- Fictional development seed. No documents and no passwords.
-- Apply once after the migrations, with pnpm db:seed.

INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
VALUES ('USD', 2, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO app.app_users (id, auth_user_id, display_name)
VALUES (
  '11111111-1111-4111-8111-111111111399',
  '11111111-1111-4111-8111-111111111398',
  'Platform Finance'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.platform_companies (
  id,
  legal_name,
  trading_name,
  registration_number,
  email,
  phone,
  default_currency_code,
  timezone,
  address_line1,
  address_line2,
  locality,
  region,
  postal_code,
  country_code,
  status,
  created_by
)
VALUES (
  '11111111-1111-4111-8111-111111111001',
  'Northwind Remit Platform Ltd',
  'Northwind Remit',
  'NW-10001',
  'desk@northwind.example',
  '+15551001000',
  'USD',
  'America/New_York',
  '10 Harbor Street',
  'Floor 2',
  'Boston',
  'MA',
  '02110',
  'US',
  'ACTIVE',
  '11111111-1111-4111-8111-111111111399'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.main_agents (
  id,
  platform_company_id,
  code,
  name,
  legal_name,
  trading_name,
  registration_number,
  email,
  phone,
  timezone,
  address_line1,
  locality,
  region,
  postal_code,
  country_code,
  status,
  created_by
)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111001',
  'harborlight',
  'Harborlight Exchange',
  'Harborlight Exchange LLC',
  'Harborlight',
  'HL-20002',
  'hello@harborlight.example',
  '+15551002000',
  'America/New_York',
  '20 Market Street',
  'Boston',
  'MA',
  '02111',
  'US',
  'ACTIVE',
  '11111111-1111-4111-8111-111111111399'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.main_agents (id, code, name)
VALUES ('22222222-2222-4222-8222-222222222222', 'kindred', 'Kindred Route')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.sub_agents (
  id,
  main_agent_id,
  code,
  name,
  email,
  phone,
  timezone,
  address_line1,
  locality,
  region,
  postal_code,
  country_code,
  status,
  created_by
)
VALUES
  (
    '11111111-1111-4111-8111-111111111201',
    '11111111-1111-4111-8111-111111111111',
    'market',
    'Market Desk',
    'market@harborlight.example',
    '+15551002001',
    'America/New_York',
    '20 Market Street',
    'Boston',
    'MA',
    '02111',
    'US',
    'ACTIVE',
    '11111111-1111-4111-8111-111111111399'
  ),
  (
    '11111111-1111-4111-8111-111111111202',
    '11111111-1111-4111-8111-111111111111',
    'north',
    'North Desk',
    'north@harborlight.example',
    '+15551002002',
    'America/New_York',
    '5 North Avenue',
    'Cambridge',
    'MA',
    '02139',
    'US',
    'ACTIVE',
    '11111111-1111-4111-8111-111111111399'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.app_users (id, auth_user_id, display_name)
VALUES
  (
    '11111111-1111-4111-8111-111111111301',
    '11111111-1111-4111-8111-111111111311',
    'Amina Ode'
  ),
  (
    '11111111-1111-4111-8111-111111111302',
    '11111111-1111-4111-8111-111111111312',
    'Bashir Cole'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role)
VALUES
  (
    '11111111-1111-4111-8111-111111111401',
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111201',
    '11111111-1111-4111-8111-111111111301',
    'OPERATOR'
  ),
  (
    '11111111-1111-4111-8111-111111111402',
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111201',
    '11111111-1111-4111-8111-111111111302',
    'OPERATOR'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.platform_grants (id, app_user_id, role)
VALUES (
  '11111111-1111-4111-8111-111111111901',
  '11111111-1111-4111-8111-111111111399',
  'PLATFORM_FINANCE'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.customers (
  id,
  main_agent_id,
  customer_reference,
  given_name,
  family_name
)
VALUES
  (
    '11111111-1111-4111-8111-111111111501',
    '11111111-1111-4111-8111-111111111111',
    'MSL-1001',
    'Maria',
    'Santos'
  ),
  (
    '22222222-2222-4222-8222-222222222501',
    '22222222-2222-4222-8222-222222222222',
    'JPL-2001',
    'Jonah',
    'Pell'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.funding_facilities (
  id,
  main_agent_id,
  currency_code,
  approved_credit_minor
)
VALUES (
  '11111111-1111-4111-8111-111111111601',
  '11111111-1111-4111-8111-111111111111',
  'USD',
  500000
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.sub_agent_limits (
  id,
  main_agent_id,
  sub_agent_id,
  currency_code,
  cap_minor
)
VALUES
  (
    '11111111-1111-4111-8111-111111111611',
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111201',
    'USD',
    500000
  ),
  (
    '11111111-1111-4111-8111-111111111612',
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111202',
    'USD',
    500000
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.operator_limits (
  id,
  main_agent_id,
  sub_agent_id,
  membership_id,
  currency_code,
  cap_minor
)
VALUES (
  '11111111-1111-4111-8111-111111111621',
  '11111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111201',
  '11111111-1111-4111-8111-111111111401',
  'USD',
  100000
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.ledger_accounts (id, main_agent_id, currency_code, kind)
VALUES
  (
    '11111111-1111-4111-8111-111111111701',
    '11111111-1111-4111-8111-111111111111',
    'USD',
    'PREPAID'
  ),
  (
    '11111111-1111-4111-8111-111111111702',
    '11111111-1111-4111-8111-111111111111',
    'USD',
    'CREDIT_RECEIVABLE'
  )
ON CONFLICT (id) DO NOTHING;
