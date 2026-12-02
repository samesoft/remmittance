import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Principal, PrincipalLookup } from "@remit/db";

const authUserIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Authenticated =
  | { status: "active"; principal: Principal; membershipQueryMs?: number }
  | { status: "unauthorized" }
  | { status: "forbidden" };

export function createRequestAuthenticator(options: {
  secret: string;
  jwksUrl?: string;
  loadPrincipal: (authUserId: string) => Promise<PrincipalLookup>;
}): (authorizationHeader: string | undefined) => Promise<Authenticated> {
  const hmacKey = new TextEncoder().encode(options.secret);
  const jwks = options.jwksUrl ? createRemoteJWKSet(new URL(options.jwksUrl)) : undefined;

  return async (authorizationHeader) => {
    if (!authorizationHeader?.startsWith("Bearer ")) {
      return { status: "unauthorized" };
    }
    const token = authorizationHeader.slice("Bearer ".length).replace(/\s+/g, "");
    if (token.length === 0) {
      return { status: "unauthorized" };
    }

    let authUserId: string;
    try {
      const header = decodeProtectedHeader(token);
      const key: Uint8Array | JWTVerifyGetKey = header.alg === "ES256" && jwks ? jwks : hmacKey;
      const verified = await jwtVerify(token, key, {
        algorithms: [header.alg === "ES256" && jwks ? "ES256" : "HS256"],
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
      return {
        status: "active",
        principal: loaded.principal,
        ...(typeof loaded.membershipQueryMs === "number" ? { membershipQueryMs: loaded.membershipQueryMs } : {}),
      };
    }
    return { status: "forbidden" };
  };
}

export type VerifiedAccessToken = {
  authUserId: string;
  email: string;
  emailVerified: boolean;
  algorithm: string;
};

export async function readVerifiedAccessToken(
  options: { secret: string; jwksUrl?: string },
  authorizationHeader: string | undefined,
): Promise<VerifiedAccessToken | undefined> {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    return undefined;
  }
  const token = authorizationHeader.slice("Bearer ".length).replace(/\s+/g, "");
  if (token.length === 0) {
    return undefined;
  }
  try {
    const header = decodeProtectedHeader(token);
    const jwks = options.jwksUrl ? createRemoteJWKSet(new URL(options.jwksUrl)) : undefined;
    const algorithm = header.alg === "ES256" && jwks ? "ES256" : "HS256";
    const key: Uint8Array | JWTVerifyGetKey =
      algorithm === "ES256" && jwks ? jwks : new TextEncoder().encode(options.secret);
    const verified = await jwtVerify(token, key, {
      algorithms: [algorithm],
      audience: "authenticated",
    });
    const subject = verified.payload.sub;
    if (typeof subject !== "string" || !authUserIdPattern.test(subject)) {
      return undefined;
    }
    const email = typeof verified.payload.email === "string" ? verified.payload.email : "";
    const metadata = verified.payload.user_metadata;
    const metadataVerified =
      typeof metadata === "object" &&
      metadata !== null &&
      "email_verified" in metadata &&
      metadata.email_verified === true;
    return {
      authUserId: subject,
      email,
      emailVerified: verified.payload.email_verified === true || metadataVerified,
      algorithm,
    };
  } catch {
    return undefined;
  }
}
