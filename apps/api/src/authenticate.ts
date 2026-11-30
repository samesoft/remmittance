import { jwtVerify } from "jose";
import type { Principal, PrincipalLookup } from "@remit/db";

const authUserIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Authenticated =
  | { status: "active"; principal: Principal }
  | { status: "unauthorized" }
  | { status: "forbidden" };

export function createRequestAuthenticator(options: {
  secret: string;
  loadPrincipal: (authUserId: string) => Promise<PrincipalLookup>;
}): (authorizationHeader: string | undefined) => Promise<Authenticated> {
  const key = new TextEncoder().encode(options.secret);

  return async (authorizationHeader) => {
    if (!authorizationHeader?.startsWith("Bearer ")) {
      return { status: "unauthorized" };
    }
    const token = authorizationHeader.slice("Bearer ".length).trim();
    if (token.length === 0) {
      return { status: "unauthorized" };
    }

    let authUserId: string;
    try {
      const verified = await jwtVerify(token, key, {
        algorithms: ["HS256"],
        audience: "authenticated",
      });
      const subject = verified.payload.sub;
      if (typeof subject !== "string" || !authUserIdPattern.test(subject)) {
        return { status: "unauthorized" };
      }
      authUserId = subject;
    } catch {
      return { status: "unauthorized" };
    }

    const loaded = await options.loadPrincipal(authUserId);
    if (loaded.status === "active") {
      return { status: "active", principal: loaded.principal };
    }
    return { status: "forbidden" };
  };
}
