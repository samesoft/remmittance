import { readVerifiedAccessToken } from "./authenticate";

export type ConfirmedIdentity =
  | { status: "ok"; authUserId: string; email: string }
  | { status: "unauthorized" }
  | { status: "unconfirmed" };

export function createIdentityResolver(options: {
  secret: string;
  jwksUrl?: string;
  supabaseUrl?: string;
  supabaseKey?: string;
}): (authorizationHeader: string | undefined) => Promise<ConfirmedIdentity> {
  return async (authorizationHeader) => {
    const verified = await readVerifiedAccessToken(options, authorizationHeader);
    if (!verified) {
      return { status: "unauthorized" };
    }
    if (options.supabaseUrl && authorizationHeader) {
      const confirmed = await supabaseUser(options.supabaseUrl, options.supabaseKey, authorizationHeader);
      if (confirmed) {
        if (confirmed.id !== verified.authUserId) {
          return { status: "unauthorized" };
        }
        if (!confirmed.emailConfirmed) {
          return { status: "unconfirmed" };
        }
        return { status: "ok", authUserId: confirmed.id, email: confirmed.email };
      }
    }
    if (verified.algorithm === "HS256" && verified.emailVerified && verified.email) {
      return { status: "ok", authUserId: verified.authUserId, email: verified.email };
    }
    return { status: "unconfirmed" };
  };
}

async function supabaseUser(
  supabaseUrl: string,
  supabaseKey: string | undefined,
  authorizationHeader: string,
): Promise<{ id: string; email: string; emailConfirmed: boolean } | undefined> {
  try {
    const response = await fetch(new URL("/auth/v1/user", supabaseUrl), {
      headers: {
        authorization: authorizationHeader,
        apikey: supabaseKey ?? "",
      },
    });
    if (!response.ok) {
      return undefined;
    }
    const body = (await response.json()) as {
      id?: string;
      email?: string;
      email_confirmed_at?: string | null;
      phone_confirmed_at?: string | null;
    };
    if (!body.id || !body.email) {
      return undefined;
    }
    return {
      id: body.id,
      email: body.email,
      emailConfirmed: Boolean(body.email_confirmed_at || body.phone_confirmed_at),
    };
  } catch {
    return undefined;
  }
}
