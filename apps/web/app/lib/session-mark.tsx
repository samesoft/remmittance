"use client";

import { useLayoutEffect } from "react";
import { readToken } from "./api";

/** Hides the workspace shell before paint when this tab has no access token. */
export function SessionMark() {
  useLayoutEffect(() => {
    try {
      if (readToken()) {
        document.documentElement.removeAttribute("data-remit-session");
        return;
      }
      document.documentElement.setAttribute("data-remit-session", "signed-out");
    } catch {
      // sessionStorage can throw in restricted browser contexts
    }
  }, []);

  return null;
}
