"use client";

import { useState } from "react";
import { apiBaseUrl } from "../lib/api";
import { useSession } from "../lib/session";
import { readMembershipId } from "../lib/workspace";
import { entryPreview } from "./preview-principals";
import { Button, InlineAlert } from "./components";

export function AgentTemplateActions({ kind }: { kind: "main-agent" | "sub-agent" }) {
  const session = useSession();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function download(): Promise<void> {
    if (entryPreview) {
      setMessage("This preview does not download templates.");
      return;
    }
    setPending(true);
    setMessage("");
    const path = kind === "main-agent" ? "/platform/agent-templates/main-agents" : "/agent/sub-agents/template";
    const headers: Record<string, string> = { authorization: `Bearer ${session.token}` };
    if (kind === "sub-agent") {
      headers["x-membership-id"] = readMembershipId();
    }
    const response = await fetch(`${apiBaseUrl()}${path}`, { headers });
    setPending(false);
    if (!response.ok) {
      setMessage(response.status === 403 ? "You cannot download this template." : "The template could not be downloaded.");
      return;
    }
    const name = fileName(response.headers.get("Content-Disposition")) ?? (kind === "main-agent" ? "same-soft-main-agents-v1.xlsx" : "same-soft-sub-agents-v1.xlsx");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <Button variant="secondary" onClick={() => void download()} disabled={pending}>
        {pending ? "Preparing template..." : "Download Excel template"}
      </Button>
      {message ? <InlineAlert tone="danger">{message}</InlineAlert> : null}
    </>
  );
}

function fileName(disposition: string | null): string | undefined {
  const match = /filename="([^"]+)"/.exec(disposition ?? "");
  return match?.[1];
}
