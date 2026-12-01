import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const authUserId = process.argv[2] ?? "";
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUserId)) {
  console.error("Usage: pnpm --filter @remit/db bootstrap:platform-admin <auth-user-id>");
  process.exit(1);
}

config({
  path: path.join(path.dirname(fileURLToPath(import.meta.url)), "../.env"),
});

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is missing. Use the privileged migration connection.");
  process.exit(1);
}

function connectionStringForNodePg(value: string): string {
  const url = new URL(value);
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode === "require" || sslmode === "prefer" || sslmode === "verify-ca") {
    url.searchParams.set("uselibpqcompat", "true");
  }
  return url.toString();
}

const client = new pg.Client({ connectionString: connectionStringForNodePg(connectionString) });

try {
  await client.connect();
  const user = await client.query<{ verified: boolean }>(
    `SELECT (email_confirmed_at IS NOT NULL OR phone_confirmed_at IS NOT NULL) AS verified
     FROM auth.users
     WHERE id = $1`,
    [authUserId],
  );
  if (user.rowCount === 0) {
    console.error("NO_AUTH_USER");
    process.exitCode = 1;
  } else if (!user.rows[0]?.verified) {
    console.error("NOT_VERIFIED");
    process.exitCode = 1;
  } else {
    await client.query(
      `INSERT INTO app.app_users (auth_user_id, display_name)
       VALUES ($1, 'Platform admin')
       ON CONFLICT (auth_user_id) DO NOTHING`,
      [authUserId],
    );
    const appUser = await client.query<{ id: string }>(
      `SELECT id FROM app.app_users WHERE auth_user_id = $1`,
      [authUserId],
    );
    await client.query(
      `INSERT INTO app.platform_grants (app_user_id, role)
       VALUES ($1, 'PLATFORM_ADMIN')
       ON CONFLICT (app_user_id, role) DO NOTHING`,
      [appUser.rows[0]?.id],
    );
    const granted = await client.query<{ display_name: string; role: string }>(
      `SELECT u.display_name, g.role
       FROM app.platform_grants g
       JOIN app.app_users u ON u.id = g.app_user_id
       WHERE u.auth_user_id = $1 AND g.role = 'PLATFORM_ADMIN'`,
      [authUserId],
    );
    console.log(JSON.stringify(granted.rows));
  }
} catch (error) {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: string }).code)
      : "FAILED";
  console.error(code);
  process.exitCode = 1;
} finally {
  await Promise.race([
    client.end(),
    new Promise((resolve) => setTimeout(resolve, 1000)),
  ]);
  process.exit(process.exitCode ?? 0);
}
