"use client";

import { useEffect, useState } from "react";
import { readToken } from "./api";

export function useSessionToken(): string {
  const [token, setToken] = useState("");
  useEffect(() => {
    setToken(readToken());
  }, []);
  return token;
}

export { apiRequest } from "./api";
