"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { canOpenOrganization } from "../../lib/staff-session";
import { useSession } from "../../lib/session";
import { Button, EmptyState, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { AccessDenied } from "../../ui/states";
import { entryPreview } from "../../ui/preview-principals";

type MainAgent = { id: string; code: string; name: string };

export default function OrganizationPage() {
  const session = useSession();
  const finance =
    session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true ||
    session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const mainAdmin =
    session.principal?.memberships.some(
      (membership) => membership.role === "MAIN_ADMIN" || membership.role === "MAIN_AGENT_ADMIN",
    ) === true;
  const [mainAgents, setMainAgents] = useState<MainAgent[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    if (!session.token || !finance) {
      return;
    }
    const listed = await apiRequest<{ mainAgents: MainAgent[] }>("/main-agents", session.token);
    if (!listed.ok) {
      setError(listed.error);
      return;
    }
    setMainAgents(listed.data.mainAgents);
    setError("");
  }

  useEffect(() => {
    if (entryPreview) {
      return;
    }
    void load();
  }, [session.token, finance]);

  async function createMainAgent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const created = await apiRequest<{ id: string }>("/main-agents", session.token, {
      method: "POST",
      body: JSON.stringify({ code: String(form.get("code")), name: String(form.get("name")) }),
    });
    if (!created.ok) {
      setError(created.error);
      return;
    }
    const seated = await apiRequest(`/main-agents/${created.data.id}/main-administrators`, session.token, {
      method: "POST",
      body: JSON.stringify({
        branchCode: String(form.get("branchCode")),
        branchName: String(form.get("branchName")),
        authUserId: String(form.get("authUserId")),
        displayName: String(form.get("displayName")),
      }),
    });
    if (!seated.ok) {
      setError(seated.error);
      return;
    }
    setNotice("Main agent created. That main admin registers sub-agents after signing in again.");
    event.currentTarget.reset();
    await session.refresh();
    await load();
  }

  if (!canOpenOrganization(session.principal)) {
    return <AccessDenied />;
  }

  return (
    <FormPage
      className="ui-page-compact"
      header={
        <PageHeader
          title="Organization"
          description="This page registers a main agent and seats its administrator. Sub-agents are registered by that main agent. This form does not create cash, credit, or a password."
        />
      }
    >
      {session.principal ? (
        <p className="hint">Signed-in Auth user id: {session.principal.authUserId}</p>
      ) : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}

      {finance ? (
        <>
          <h2>Main agents</h2>
          {mainAgents.length === 0 ? (
            <EmptyState
              title="No active main agents"
              description="Create a main agent and seat its administrator. This does not create cash or credit."
            />
          ) : null}
          <ul className="agent-chip-list">
            {mainAgents.map((agent) => (
              <li key={agent.id}>
                {agent.name} · {agent.code}
              </li>
            ))}
          </ul>
          <form className="ui-form" key={session.principal?.authUserId ?? "main-agent"} onSubmit={createMainAgent}>
            <label>
              Company code
              <input name="code" required />
            </label>
            <label>
              Company name
              <input name="name" required />
            </label>
            <label>
              Desk code
              <input name="branchCode" required />
            </label>
            <label>
              Desk name
              <input name="branchName" required />
            </label>
            <label>
              Main admin Auth user id
              <input name="authUserId" required defaultValue={session.principal?.authUserId ?? ""} />
            </label>
            <label>
              Main admin name
              <input name="displayName" required />
            </label>
            <Button type="submit">Create main agent</Button>
          </form>
        </>
      ) : (
        <p>Creating a main agent stays with the superadmin.</p>
      )}

      {mainAdmin ? (
        <p>
          Sub-agents are registered by the main agent. <Link href="/agent/sub-agents">Open Sub-agents.</Link>
        </p>
      ) : null}
    </FormPage>
  );
}
