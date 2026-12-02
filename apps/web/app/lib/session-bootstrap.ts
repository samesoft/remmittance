import { apiBaseUrl, type ApiResult, type Principal } from "./api";

export type PrincipalLoad = {
  result: ApiResult<Principal>;
  durationMs: number;
  requestId: string;
  meDurationMs: number;
  membershipQueryMs: number;
  shared: boolean;
  apiBase: string;
};

const meTimeoutMs = 15_000;

let inflightToken = "";
let inflight: Promise<PrincipalLoad> | null = null;

/** Drop a shared in-flight /me so Retry starts a new request. */
export function resetPrincipalLoad(): void {
  inflight = null;
  inflightToken = "";
}

/** True when the JWT payload exp is missing/unreadable or already past. Does not verify the signature. */
export function accessTokenExpired(token: string): boolean {
  const parts = token.replace(/\s+/g, "").split(".");
  if (parts.length < 2 || !parts[1]) {
    return true;
  }
  try {
    const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(json) as { exp?: unknown };
    if (typeof payload.exp !== "number") {
      return true;
    }
    return payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

/** One shared GET /me for the current access token. Callers must not grant access from cache. */
export function loadCurrentPrincipal(token: string): Promise<PrincipalLoad> {
  const accessToken = token.replace(/\s+/g, "");
  if (!accessToken) {
    return Promise.resolve({
      result: { ok: false, status: 401, error: "unauthorized" },
      durationMs: 0,
      requestId: "",
      meDurationMs: 0,
      membershipQueryMs: 0,
      shared: false,
      apiBase: apiBaseUrl(),
    });
  }
  if (accessTokenExpired(accessToken)) {
    return Promise.resolve({
      result: { ok: false, status: 401, error: "unauthorized" },
      durationMs: 0,
      requestId: "",
      meDurationMs: 0,
      membershipQueryMs: 0,
      shared: false,
      apiBase: apiBaseUrl(),
    });
  }
  if (inflight && inflightToken === accessToken) {
    return inflight.then((load) => ({ ...load, shared: true }));
  }

  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const ownerToken = accessToken;
  inflightToken = accessToken;
  const pending = (async (): Promise<PrincipalLoad> => {
    let response: Response;
    try {
      response = await fetchWithTimeout(`${apiBaseUrl()}/me`, {
        headers: { authorization: `Bearer ${accessToken}` },
      }, meTimeoutMs);
    } catch {
      return {
        result: { ok: false, status: 0, error: "unavailable" },
        durationMs: elapsed(started),
        requestId: "",
        meDurationMs: 0,
        membershipQueryMs: 0,
        shared: false,
        apiBase: apiBaseUrl(),
      };
    }
    const requestId = response.headers.get("x-request-id") ?? "";
    const meDurationMs = Number(response.headers.get("x-me-duration-ms") ?? "0") || 0;
    const membershipQueryMs = Number(response.headers.get("x-membership-duration-ms") ?? "0") || 0;
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      const error =
        typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
          ? data.error
          : "invalid_request";
      return {
        result: { ok: false, status: response.status, error },
        durationMs: elapsed(started),
        requestId,
        meDurationMs,
        membershipQueryMs,
        shared: false,
        apiBase: apiBaseUrl(),
      };
    }
    return {
      result: { ok: true, status: response.status, data: data as Principal },
      durationMs: elapsed(started),
      requestId,
      meDurationMs,
      membershipQueryMs,
      shared: false,
      apiBase: apiBaseUrl(),
    };
  })().finally(() => {
    if (inflightToken === ownerToken) {
      inflight = null;
      inflightToken = "";
    }
  });

  inflight = pending;
  return pending;
}

export function logSessionDiag(
  event: string,
  fields: Record<string, string | number | boolean | undefined>,
): void {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) {
      continue;
    }
    if (/token|password|cookie|authorization|secret/i.test(key)) {
      continue;
    }
    safe[key] = value;
  }
  console.info(`[session] ${event}`, safe);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function elapsed(started: number): number {
  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  return Math.round(end - started);
}
