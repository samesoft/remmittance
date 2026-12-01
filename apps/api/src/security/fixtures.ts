import type pg from "pg";

export const secret = "security-verification-secret";
export const callbackSecret = "security-callback-secret";

export const tenant = "51111111-1111-4111-8111-111111111111";
export const otherTenant = "51111111-1111-4111-8111-111111111112";
export const branch = "51111111-1111-4111-8111-111111111201";
export const otherBranch = "51111111-1111-4111-8111-111111111202";
export const foreignBranch = "51111111-1111-4111-8111-111111111203";

export const aminaUser = "51111111-1111-4111-8111-111111111011";
export const aminaAuth = "51111111-1111-4111-8111-111111111012";
export const aminaMembership = "51111111-1111-4111-8111-111111111013";
export const bashirUser = "51111111-1111-4111-8111-111111111021";
export const bashirAuth = "51111111-1111-4111-8111-111111111022";
export const bashirMembership = "51111111-1111-4111-8111-111111111023";
export const caraUser = "51111111-1111-4111-8111-111111111031";
export const caraAuth = "51111111-1111-4111-8111-111111111032";
export const caraMembership = "51111111-1111-4111-8111-111111111033";
export const danaUser = "51111111-1111-4111-8111-111111111041";
export const danaAuth = "51111111-1111-4111-8111-111111111042";
export const danaMembership = "51111111-1111-4111-8111-111111111043";
export const danielUser = "51111111-1111-4111-8111-111111111051";
export const danielAuth = "51111111-1111-4111-8111-111111111052";
export const danielMembership = "51111111-1111-4111-8111-111111111053";
export const disabledUser = "51111111-1111-4111-8111-111111111061";
export const disabledAuth = "51111111-1111-4111-8111-111111111062";
export const disabledMembership = "51111111-1111-4111-8111-111111111063";
export const mainAdminUser = "51111111-1111-4111-8111-111111111071";
export const mainAdminAuth = "51111111-1111-4111-8111-111111111072";
export const mainAdminMembership = "51111111-1111-4111-8111-111111111073";
export const branchAdminUser = "51111111-1111-4111-8111-111111111081";
export const branchAdminAuth = "51111111-1111-4111-8111-111111111082";
export const branchAdminMembership = "51111111-1111-4111-8111-111111111083";
export const reviewerUser = "51111111-1111-4111-8111-111111111091";
export const reviewerAuth = "51111111-1111-4111-8111-111111111092";
export const reviewerMembership = "51111111-1111-4111-8111-111111111093";
export const foreignReviewerUser = "51111111-1111-4111-8111-1111111110a1";
export const foreignReviewerAuth = "51111111-1111-4111-8111-1111111110a2";
export const foreignReviewerMembership = "51111111-1111-4111-8111-1111111110a3";
export const makerUser = "51111111-1111-4111-8111-1111111110b1";
export const makerAuth = "51111111-1111-4111-8111-1111111110b2";
export const checkerUser = "51111111-1111-4111-8111-1111111110c1";
export const checkerAuth = "51111111-1111-4111-8111-1111111110c2";

export const maria = "51111111-1111-4111-8111-111111111301";
export const nora = "51111111-1111-4111-8111-111111111302";
export const foreignCustomer = "51111111-1111-4111-8111-111111111303";

export const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);

export async function seedSecurityWorld(admin: pg.Client): Promise<void> {
  await admin.query("TRUNCATE app.main_agents, app.app_users CASCADE");
  await admin.query(
    `INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
     VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING`,
  );
  await admin.query(
    `INSERT INTO app.main_agents (id, code, name) VALUES
       ($1, 'harbor-security', 'Harbor Security'),
       ($2, 'other-security', 'Other Security')`,
    [tenant, otherTenant],
  );
  await admin.query(
    `INSERT INTO app.sub_agents (id, main_agent_id, code, name) VALUES
       ($1, $4, 'market', 'Market'),
       ($2, $4, 'north', 'North'),
       ($3, $5, 'foreign', 'Foreign')`,
    [branch, otherBranch, foreignBranch, tenant, otherTenant],
  );
  await admin.query(
    `INSERT INTO app.sub_agent_limits (main_agent_id, sub_agent_id, currency_code, cap_minor) VALUES
       ($1, $2, 'USD', 5000000),
       ($1, $3, 'USD', 5000000),
       ($4, $5, 'USD', 5000000)`,
    [tenant, branch, otherBranch, otherTenant, foreignBranch],
  );
  await admin.query(
    `INSERT INTO app.app_users (id, auth_user_id, display_name, disabled_at) VALUES
       ($1, $2, 'Amina', NULL),
       ($3, $4, 'Bashir', NULL),
       ($5, $6, 'Cara', NULL),
       ($7, $8, 'Dana', NULL),
       ($9, $10, 'Daniel', NULL),
       ($11, $12, 'Disabled', clock_timestamp()),
       ($13, $14, 'Main Admin', NULL),
       ($15, $16, 'Branch Admin', NULL),
       ($17, $18, 'Reviewer', NULL),
       ($19, $20, 'Foreign Reviewer', NULL),
       ($21, $22, 'Maker', NULL),
       ($23, $24, 'Checker', NULL)`,
    [
      aminaUser, aminaAuth, bashirUser, bashirAuth, caraUser, caraAuth, danaUser, danaAuth,
      danielUser, danielAuth, disabledUser, disabledAuth, mainAdminUser, mainAdminAuth,
      branchAdminUser, branchAdminAuth, reviewerUser, reviewerAuth, foreignReviewerUser,
      foreignReviewerAuth, makerUser, makerAuth, checkerUser, checkerAuth,
    ],
  );
  await admin.query(
    `INSERT INTO app.memberships (id, main_agent_id, sub_agent_id, app_user_id, role) VALUES
       ($1, $2, $3, $4, 'OPERATOR'),
       ($5, $2, $3, $6, 'OPERATOR'),
       ($7, $2, $8, $9, 'OPERATOR'),
       ($10, $11, $12, $13, 'OPERATOR'),
       ($14, $2, $3, $15, 'OPERATOR'),
       ($16, $2, $3, $17, 'OPERATOR'),
       ($18, $2, $3, $19, 'MAIN_ADMIN'),
       ($20, $2, $3, $21, 'BRANCH_ADMIN'),
       ($22, $2, $3, $23, 'DOCUMENT_REVIEWER'),
       ($24, $11, $12, $25, 'DOCUMENT_REVIEWER')`,
    [
      aminaMembership, tenant, branch, aminaUser,
      bashirMembership, bashirUser,
      caraMembership, otherBranch, caraUser,
      danaMembership, otherTenant, foreignBranch, danaUser,
      danielMembership, danielUser,
      disabledMembership, disabledUser,
      mainAdminMembership, mainAdminUser,
      branchAdminMembership, branchAdminUser,
      reviewerMembership, reviewerUser,
      foreignReviewerMembership, foreignReviewerUser,
    ],
  );
  await admin.query(
    `INSERT INTO app.platform_grants (app_user_id, role) VALUES
       ($1, 'PLATFORM_FINANCE'), ($2, 'PLATFORM_FINANCE')`,
    [makerUser, checkerUser],
  );
  await admin.query(
    `INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name) VALUES
       ($1, $4, 'CUS-MARIA', 'Maria', 'Santos'),
       ($2, $4, 'CUS-NORA', 'Nora', 'Santos'),
       ($3, $5, 'CUS-FOREIGN', 'Other', 'Person')`,
    [maria, nora, foreignCustomer, tenant, otherTenant],
  );
  await admin.query(
    `UPDATE app.main_agents
     SET sending_currency_code = 'USD', compliance_timezone = 'Africa/Nairobi'
     WHERE id = $1`,
    [tenant],
  );
  await admin.query(`UPDATE app.customers SET residence_country = 'US' WHERE id = $1`, [maria]);
  await admin.query(
    `INSERT INTO app.sending_rule_versions (
       main_agent_id, scope_country, version_number, status, single_mode, monthly_mode,
       currency_code, timezone, effective_on, created_by, published_by, published_at
     ) VALUES (
       $1, 'US', 1, 'PUBLISHED', 'NO_THRESHOLD', 'NO_THRESHOLD',
       'USD', 'Africa/Nairobi', DATE '2026-01-01', $2, $3, clock_timestamp()
     )`,
    [tenant, aminaUser, bashirUser],
  );
  await admin.query(
    `INSERT INTO app.agent_legal_cases (main_agent_id, status, approved_legal_name, approved_at)
     SELECT id, 'APPROVED', name, clock_timestamp() FROM app.main_agents`,
  );
  await admin.query(
    `INSERT INTO app.receipt_issuer_versions (
       main_agent_id, outlet_sub_agent_id, receipt_type, version_number, status,
       show_legal_name, show_trading_name, show_issuer_address, show_outlet_name, show_outlet_address,
       registration_codes, created_by, published_by, published_at
     )
     SELECT s.main_agent_id, s.id, kind.receipt_type, 1, 'PUBLISHED',
            true, false, false, true, false, '{}', $1, $2, clock_timestamp()
     FROM app.sub_agents s
     CROSS JOIN (VALUES ('SEND'), ('PAYOUT')) AS kind(receipt_type)`,
    [aminaUser, bashirUser],
  );
}
