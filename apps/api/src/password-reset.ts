export type PasswordReset = {
  lookupEmail(authUserId: string): Promise<string | null>;
  lookupEmails(authUserIds: string[]): Promise<Map<string, string>>;
  send(email: string): Promise<boolean>;
};

export function createPasswordReset(options: {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  fetchImpl?: typeof fetch;
}): PasswordReset | undefined {
  if (!options.supabaseUrl || !options.serviceRoleKey) {
    return undefined;
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const key = options.serviceRoleKey;
  const root = options.supabaseUrl;

  return {
    async lookupEmail(authUserId) {
      try {
        const response = await fetchImpl(new URL(`/auth/v1/admin/users/${authUserId}`, root), {
          headers: { apikey: key, authorization: `Bearer ${key}` },
        });
        if (!response.ok) {
          return null;
        }
        const body = (await response.json()) as { email?: unknown };
        return typeof body.email === "string" && body.email.includes("@") ? body.email : null;
      } catch {
        return null;
      }
    },
    async lookupEmails(authUserIds) {
      const wanted = new Set(authUserIds.filter((id) => id.length > 0));
      const found = new Map<string, string>();
      if (wanted.size === 0) {
        return found;
      }
      try {
        for (let page = 1; page <= 5 && found.size < wanted.size; page += 1) {
          const response = await fetchImpl(new URL(`/auth/v1/admin/users?page=${page}&per_page=200`, root), {
            headers: { apikey: key, authorization: `Bearer ${key}` },
          });
          if (!response.ok) {
            return found;
          }
          const body = (await response.json()) as { users?: Array<{ id?: unknown; email?: unknown }> };
          const listed = Array.isArray(body.users) ? body.users : [];
          for (const user of listed) {
            if (typeof user.id === "string" && wanted.has(user.id) && typeof user.email === "string" && user.email.includes("@")) {
              found.set(user.id, user.email);
            }
          }
          if (listed.length < 200) {
            break;
          }
        }
      } catch {
        return found;
      }
      return found;
    },
    async send(email) {
      try {
        const response = await fetchImpl(new URL("/auth/v1/recover", root), {
          method: "POST",
          headers: {
            apikey: key,
            authorization: `Bearer ${key}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ email }),
        });
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}
