"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clearToken, readToken, type Principal, apiRequest } from "./api";

type SessionValue = {
  token: string;
  principal: Principal | null;
  error: string;
  refresh: () => Promise<void>;
  signOut: () => void;
};

const SessionContext = createContext<SessionValue | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [error, setError] = useState("");

  async function refresh(): Promise<void> {
    const current = readToken();
    setToken(current);
    if (!current) {
      setPrincipal(null);
      router.replace("/");
      return;
    }
    const result = await apiRequest<Principal>("/me", current);
    if (!result.ok) {
      setPrincipal(null);
      setError(result.error);
      return;
    }
    setPrincipal(result.data);
    setError("");
  }

  useEffect(() => {
    void refresh();
  }, []);

  function signOut(): void {
    clearToken();
    setToken("");
    setPrincipal(null);
    router.replace("/");
  }

  return (
    <SessionContext.Provider value={{ token, principal, error, refresh, signOut }}>
      {children}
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
