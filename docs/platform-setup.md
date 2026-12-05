# Platform setup

The first platform administrator is an existing Supabase Auth user. Public signup does not become an administrator. There is no public bootstrap route and no default admin password.

Run this once from the repository, with `packages/db/.env` pointing at the privileged migration connection. Pass the Auth user id. The user must already exist and be verified (`email_confirmed_at` or `phone_confirmed_at`).

```text
pnpm --filter @remit/db bootstrap:platform-admin <auth-user-id>
```

The command creates the application user when that Auth user has none, then inserts `PLATFORM_ADMIN`. Running it again does not add a second grant. It prints the display name and role. It does not print the database URL, the access token, or a password.

`app_runtime` cannot insert platform grants. The API process cannot perform this step.

After the grant, sign in at `/login` with that user's email and password. Organization setup is `/platform/company`. Creating the Auth user does not grant this role, and this command does not create the Auth user.

A signed-in platform administrator opens `/platform/users` to create another platform administrator or a platform finance user. The form takes a display name, a username, a password, and one of those two roles. The password is written only to Supabase Auth. The sign-in address is `<username>@staff.remit.local`. Staff sign-in accepts that username or a full email. Platform finance cannot open the page. The API calls `app.provision_platform_user`, which checks that the caller is an active platform administrator, and still cannot insert `platform_grants` directly. Edit on that page changes the username and password. The form asks for the new password and the new password again. An active platform administrator does not enter the current password. `app.update_platform_sign_in` writes either change only for a platform user. The password is written only to Auth. `/platform/role-menus` assigns the menus a role can open. Save role on `/platform/users` leaves that person with one platform role through `app.set_single_platform_role`.
