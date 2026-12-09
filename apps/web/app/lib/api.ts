import { clearCounterTransfer } from "./counter-transfer";

export type ApiFailure = {
  ok: false;
  status: number;
  error: string;
  field?: string;
  message?: string;
  fields?: Record<string, string>;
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
  platformRoles: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE" | "PLATFORM_COMPLIANCE">;
  platformCompanyName?: string;
  displayName?: string;
  username?: string;
  mustChangePassword?: boolean;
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
const principalKey = "remit.principal";
const principalCookie = "remit_principal";

export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";
  if (typeof window === "undefined") {
    return configured;
  }
  try {
    const url = new URL(configured);
    const pageHost = window.location.hostname;
    if ((url.hostname === "127.0.0.1" || url.hostname === "localhost") && privateLanHost(pageHost)) {
      url.hostname = pageHost;
      return url.origin;
    }
  } catch {
    return configured;
  }
  return configured;
}

function privateLanHost(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return false;
  }
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => octet > 255)) {
    return false;
  }
  const [first = -1, second = -1] = octets;
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

export function readToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.sessionStorage.getItem(tokenKey) ?? "";
}

export function saveToken(token: string): void {
  window.sessionStorage.setItem(tokenKey, token.replace(/\s+/g, ""));
  document.documentElement.removeAttribute("data-remit-session");
}

export function readCachedPrincipal(token: string): Principal | null {
  if (!token || typeof window === "undefined") {
    return null;
  }
  const raw = window.sessionStorage.getItem(principalKey);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { token?: unknown; principal?: Principal };
    if (parsed.token !== token || typeof parsed.principal?.appUserId !== "string") {
      return null;
    }
    return parsed.principal;
  } catch {
    return null;
  }
}

export function saveCachedPrincipal(token: string, principal: Principal): void {
  window.sessionStorage.setItem(principalKey, JSON.stringify({ token, principal }));
  writePrincipalCookie(principal);
}

export function principalFromCookie(value: string | undefined): Principal | null {
  if (!value) {
    return null;
  }
  for (const candidate of [value, safeDecode(value)]) {
    const parsed = parsePrincipal(candidate);
    if (parsed) {
      return parsed;
    }
  }
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parsePrincipal(raw: string): Principal | null {
  try {
    const parsed = JSON.parse(raw) as Principal;
    if (typeof parsed.appUserId !== "string" || typeof parsed.authUserId !== "string") {
      return null;
    }
    if (!Array.isArray(parsed.platformRoles) || !Array.isArray(parsed.memberships)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearToken(): void {
  window.sessionStorage.removeItem(tokenKey);
  window.sessionStorage.removeItem(principalKey);
  clearCounterTransfer();
  writePrincipalCookie(null);
  document.documentElement.setAttribute("data-remit-session", "signed-out");
}

function writePrincipalCookie(principal: Principal | null): void {
  if (typeof document === "undefined") {
    return;
  }
  if (!principal) {
    document.cookie = `${principalCookie}=; Path=/; Max-Age=0; SameSite=Lax`;
    return;
  }
  const payload = encodeURIComponent(JSON.stringify(principal));
  if (payload.length > 3500) {
    document.cookie = `${principalCookie}=; Path=/; Max-Age=0; SameSite=Lax`;
    return;
  }
  document.cookie = `${principalCookie}=${payload}; Path=/; Max-Age=43200; SameSite=Lax`;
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

function stringMap(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fields: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") {
      fields[key] = item;
    }
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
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
    const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
    const error = typeof record.error === "string" ? record.error : "invalid_request";
    const field = typeof record.field === "string" ? record.field : undefined;
    const message = typeof record.message === "string" ? record.message : undefined;
    const fields = stringMap(record.fields);
    return { ok: false, status: response.status, error, field, message, fields };
  }
  return { ok: true, status: response.status, data: data as T };
}

export function transientApiStatus(status: number): boolean {
  return status === 0 || status >= 500;
}

export async function requestUntilSettled<T>(
  request: () => Promise<ApiResult<T>>,
  attempts = 3,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<ApiResult<T>> {
  let last: ApiResult<T> = { ok: false, status: 0, error: "unavailable" };
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await request();
    if (last.ok || !transientApiStatus(last.status) || attempt === attempts - 1) {
      return last;
    }
    // A refused connection rarely recovers in the next few hundred milliseconds.
    // Keep a short pause for a restarting API, then stop waiting on the sign-in screen.
    await wait(last.status === 0 ? 400 : 300 * (attempt + 1));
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
