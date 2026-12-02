"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clearToken, readToken, requestUntilSettled, transientApiStatus, type Principal, apiRequest } from "./api";
import { workspaceChoices } from "./staff-session";
import { AccessDenied, ErrorState, LoadingState } from "../ui/states";

type SessionStatus = "loading" | "anonymous" | "ready" | "denied" | "unavailable" | "unassigned";

type SessionValue = {
  token: string;
  principal: Principal | null;
  error: string;
  refresh: () => Promise<void>;
  signOut: () => void;
};

const SessionContext = createContext<SessionValue | undefined>(undefined);

export function SessionProvider({
  children,
  previewPrincipal,
}: {
  children: ReactNode;
  previewPrincipal?: Principal;
}) {
  const router = useRouter();
  const restoring = useRef(false);
  const [token, setToken] = useState(previewPrincipal ? "preview" : "");
  const [principal, setPrincipal] = useState<Principal | null>(previewPrincipal ?? null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<SessionStatus>(previewPrincipal ? "ready" : "loading");

  async function refresh(mode: "wait" | "once" = "wait"): Promise<void> {
    if (previewPrincipal) {
      setPrincipal(previewPrincipal);
      setToken("preview");
      setError("");
      setStatus("ready");
      return;
    }
    if (restoring.current) {
      return;
    }
    restoring.current = true;
    try {
      const current = readToken();
      setToken(current);
      if (!current) {
        setPrincipal(null);
        setError("");
        setStatus("anonymous");
        router.replace("/login");
        return;
      }
      const result =
        mode === "wait"
          ? await requestUntilSettled(() => apiRequest<Principal>("/me", current))
          : await apiRequest<Principal>("/me", current);
      if (!result.ok) {
        if (result.status === 401) {
          clearToken();
          setToken("");
          setPrincipal(null);
          setError("");
          setStatus("anonymous");
          router.replace("/login");
          return;
        }
        if (transientApiStatus(result.status)) {
          if (mode === "wait") {
            setPrincipal(null);
            setError("unavailable");
            setStatus("unavailable");
          }
          return;
        }
        setPrincipal(null);
        setError("forbidden");
        setStatus("denied");
        return;
      }
      setPrincipal(result.data);
      setError("");
      setStatus(workspaceChoices(result.data).length === 0 ? "unassigned" : "ready");
    } finally {
      restoring.current = false;
    }
  }

  useEffect(() => {
    if (previewPrincipal) {
      return;
    }
    void refresh();
  }, []);

  useEffect(() => {
    if (previewPrincipal || status !== "unavailable") {
      return;
    }
    const timer = window.setInterval(() => {
      void refresh("once");
    }, 3000);
    return () => window.clearInterval(timer);
  }, [status, previewPrincipal]);

  function signOut(): void {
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
        <ErrorState title="The service is unavailable" onRetry={() => void refresh()} />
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
