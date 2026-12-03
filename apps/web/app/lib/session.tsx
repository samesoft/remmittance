"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clearToken, readToken, saveCachedPrincipal, transientApiStatus, type Principal } from "./api";
import { loadCurrentPrincipal, logSessionDiag, resetPrincipalLoad } from "./session-bootstrap";
import { workspaceChoices } from "./staff-session";
import { AccessDenied, ErrorState, LoadingState } from "../ui/states";

type SessionStatus = "loading" | "anonymous" | "ready" | "denied" | "unavailable" | "unassigned";

type SessionValue = {
  token: string;
  principal: Principal | null;
  error: string;
  refresh: (options?: { fresh?: boolean }) => Promise<void>;
  signOut: () => void;
};

const SessionContext = createContext<SessionValue | undefined>(undefined);

export function SessionProvider({
  children,
  previewPrincipal,
}: {
  children: ReactNode;
  previewPrincipal?: Principal;
  /** Accepted for layout compatibility. Never used to grant workspace access. */
  initialPrincipal?: Principal | null;
}) {
  const router = useRouter();
  const generation = useRef(0);
  const [token, setToken] = useState(previewPrincipal ? "preview" : "");
  const [principal, setPrincipal] = useState<Principal | null>(previewPrincipal ?? null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<SessionStatus>(previewPrincipal ? "ready" : "loading");

  async function refresh(options: { fresh?: boolean } = {}): Promise<void> {
    if (previewPrincipal) {
      setPrincipal(previewPrincipal);
      setToken("preview");
      setError("");
      setStatus("ready");
      return;
    }
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    const mine = ++generation.current;
    const current = readToken();
    setToken(current);
    if (!current) {
      setPrincipal(null);
      setError("");
      setStatus("anonymous");
      router.replace("/login");
      logSessionDiag("session_init", {
        outcome: "anonymous",
        durationMs: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started),
      });
      return;
    }
    if (options.fresh) {
      resetPrincipalLoad();
    }
    // Do not grant access from a cached principal. Clear until /me succeeds.
    setPrincipal(null);
    setStatus("loading");
    const load = await loadCurrentPrincipal(current);
    if (mine !== generation.current) {
      return;
    }
    logSessionDiag("me", {
      status: load.result.status,
      durationMs: load.durationMs,
      meDurationMs: load.meDurationMs || undefined,
      membershipQueryMs: load.membershipQueryMs || undefined,
      requestId: load.requestId || undefined,
      shared: load.shared,
      apiBase: load.apiBase,
      initMs: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started),
    });
    if (!load.result.ok) {
      if (load.result.status === 401) {
        clearToken();
        setToken("");
        setPrincipal(null);
        setError("");
        setStatus("anonymous");
        router.replace("/login");
        return;
      }
      if (transientApiStatus(load.result.status)) {
        // Keep the access token. Retry re-runs /me only.
        setPrincipal(null);
        setError("unavailable");
        setStatus("unavailable");
        return;
      }
      setPrincipal(null);
      setError("forbidden");
      setStatus("denied");
      return;
    }
    saveCachedPrincipal(current, load.result.data);
    setPrincipal(load.result.data);
    setError("");
    setStatus(workspaceChoices(load.result.data).length === 0 ? "unassigned" : "ready");
  }

  useEffect(() => {
    if (previewPrincipal) {
      return;
    }
    void refresh();
    return () => {
      // Invalidate this mount's in-flight refresh so a remount owns the next result.
      generation.current += 1;
    };
  }, [previewPrincipal]);

  function signOut(): void {
    generation.current += 1;
    clearToken();
    setToken("");
    setPrincipal(null);
    setError("");
    setStatus("anonymous");
    router.replace("/login");
  }

  const value = { token, principal, error, refresh, signOut };

  return (
    <SessionContext.Provider value={value}>
      {status === "loading" ? <LoadingState label="Checking the session." /> : null}
      {status === "unavailable" ? (
        <ErrorState
          title="The service is unavailable"
          detail="The session could not be verified. Retry when the API is reachable."
          onRetry={() => void refresh({ fresh: true })}
        />
      ) : null}
      {status === "denied" ? <AccessDenied onSignOut={signOut} /> : null}
      {status === "unassigned" ? (
        <AccessDenied
          title="No workspace assigned"
          detail="This account is signed in and has no active membership."
          onSignOut={signOut}
        />
      ) : null}
      {status === "ready" ? children : null}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("SessionProvider is missing");
  }
  return value;
}
