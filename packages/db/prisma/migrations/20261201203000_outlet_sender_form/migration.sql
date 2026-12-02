ALTER TABLE app.main_agents
  ADD COLUMN operating_country CHAR(2);

ALTER TABLE app.main_agents
  ADD CONSTRAINT main_agents_operating_country_shape
  CHECK (operating_country IS NULL OR operating_country ~ '^[A-Z]{2}$');

ALTER TABLE app.customer_form_versions
  ADD COLUMN main_agent_id UUID REFERENCES app.main_agents (id);

ALTER TABLE app.customer_intake_sessions
  ALTER COLUMN residence_country DROP NOT NULL;

ALTER TABLE app.customer_intake_sessions
  ADD COLUMN outlet_country CHAR(2);

ALTER TABLE app.customer_intake_sessions
  ADD CONSTRAINT customer_intake_sessions_outlet_country
  CHECK (outlet_country IS NULL OR outlet_country ~ '^[A-Z]{2}$');
