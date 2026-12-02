export type ApiFailure = {
  ok: false;
  status: number;
  error: string;
};

export type ApiSuccess<T> = {
  ok: true;
  status: number;
  data: T;
};

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export type Principal = {
  appUserId: string;
  authUserId: string;
  platformRoles: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE">;
  platformCompanyName?: string;
  memberships: Array<{
    id: string;
    mainAgentId: string;
    subAgentId: string;
    businessName: string;
    branchName: string;
    role:
      | "MAIN_ADMIN"
      | "MAIN_AGENT_ADMIN"
      | "BRANCH_ADMIN"
      | "SUB_AGENT_ADMIN"
      | "OPERATOR"
      | "DOCUMENT_REVIEWER";
  }>;
};

const tokenKey = "remit.accessToken";

export function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";
}

export function readToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.sessionStorage.getItem(tokenKey) ?? "";
}

export function saveToken(token: string): void {
  window.sessionStorage.setItem(tokenKey, token.replace(/\s+/g, ""));
}

export function clearToken(): void {
  window.sessionStorage.removeItem(tokenKey);
}

export function idempotencyKey(): string {
  return crypto.randomUUID();
}

export function dollarsToMinor(input: string): number | undefined {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return undefined;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : undefined;
}

export function formatMinor(amount: number, currency = "USD"): string {
  if (!/^[A-Z]{3}$/.test(currency)) {
    return `${amount} ${currency}`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount / 100);
}

export async function apiRequest<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      ...init,
      headers: {
        ...(init.body instanceof FormData || init.body instanceof Blob || init.body instanceof ArrayBuffer
          ? {}
          : init.body
            ? { "content-type": "application/json" }
            : {}),
        authorization: `Bearer ${token}`,
        ...init.headers,
      },
    });
  } catch {
    return { ok: false, status: 0, error: "unavailable" };
  }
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
    return { ok: false, status: response.status, error };
  }
  return { ok: true, status: response.status, data: data as T };
}

export function transientApiStatus(status: number): boolean {
  return status === 0 || status >= 500;
}

export async function requestUntilSettled<T>(
  request: () => Promise<ApiResult<T>>,
  attempts = 8,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<ApiResult<T>> {
  let last: ApiResult<T> = { ok: false, status: 0, error: "unavailable" };
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await request();
    if (last.ok || !transientApiStatus(last.status) || attempt === attempts - 1) {
      return last;
    }
    await wait(300 * (attempt + 1));
  }
  return last;
}

export async function apiDownload(
  path: string,
  token: string,
): Promise<{ ok: true; blob: Blob; fileName: string } | ApiFailure> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, error: "unavailable" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, error: "not_found" };
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const matched = disposition.match(/filename="([^"]+)"/);
  return {
    ok: true,
    blob: await response.blob(),
    fileName: matched?.[1] ?? "document.pdf",
  };
}
