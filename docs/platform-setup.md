# Platform setup

The first platform administrator is an existing Supabase Auth user. Public signup does not become an administrator. There is no public bootstrap route and no default admin password.

Run this once from the repository, with `packages/db/.env` pointing at the privileged migration connection. Pass the Auth user id. The user must already exist and be verified (`email_confirmed_at` or `phone_confirmed_at`).

```text
pnpm --filter @remit/db bootstrap:platform-admin <auth-user-id>
```

The command creates the application user when that Auth user has none, then inserts `PLATFORM_ADMIN`. Running it again does not add a second grant. It prints the display name and role. It does not print the database URL, the access token, or a password.

`app_runtime` cannot insert platform grants. The API process cannot perform this step.

After the grant, sign in at `/login` with that user's email and password. Organization setup is `/platform/company`. Creating the Auth user does not grant this role, and this command does not create the Auth user.
