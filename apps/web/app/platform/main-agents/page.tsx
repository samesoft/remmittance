"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { ButtonLink, DataTable, EmptyState, FilterBar, PageHeader, StatusBadge } from "../../ui/components";
import { AgentTemplateActions } from "../../ui/agent-template-actions";
import { AgentImportPanel, onboardingHref } from "../../ui/agent-import-panel";
import { ListPage } from "../../ui/patterns";
import { ErrorState, LoadingState } from "../../ui/states";

type AgentRow = {
  id: string;
  code: string;
  legalName: string;
  countryCode: string;
  status: string;
  inviteState: string;
  fundingLabel: string;
};

const preview = process.env.NEXT_PUBLIC_ENTRY_PREVIEW === "demo";

export default function MainAgentsPage() {
  const session = useSession();
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"loading" | "ready" | "error">(preview ? "ready" : "loading");

  function load(): void {
    if (!session.token || !session.principal?.platformRoles.includes("PLATFORM_ADMIN")) {
      return;
    }
    void apiRequest<{ mainAgents: AgentRow[] }>("/platform/main-agents", session.token).then((result) => {
      if (result.ok) {
        setAgents(result.data.mainAgents);
        setError("");
        setPhase("ready");
      } else {
        setError(result.error);
        setPhase("error");
      }
    });
  }

  useEffect(() => {
    if (preview) {
      return;
    }
    load();
  }, [session.token, session.principal]);

  const filtered = agents.filter((agent) => {
    const invite = invitePresentation(agent.inviteState).text;
    const haystack = `${agent.code} ${agent.legalName} ${agent.countryCode} ${agent.fundingLabel} ${invite}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  });

  return (
    <ListPage
      className="ui-list-compact"
      header={
        <PageHeader
          title="Main agents"
          description="Tenants that hold the prepaid balance and the approved credit facility."
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/company">Platform</Link>
              </li>
              <li aria-current="page">Main agents</li>
            </ol>
          }
          action={
            <div className="ui-page-action">
              <ButtonLink href="/platform/main-agents/new">Create main agent</ButtonLink>
              <AgentTemplateActions kind="main-agent" />
            </div>
          }
        />
      }
    >
      {phase === "ready" && agents.length > 0 || session.principal?.platformRoles.includes("PLATFORM_ADMIN") ? (
        <div className="agent-toolbar">
          {phase === "ready" && agents.length > 0 ? (
            <FilterBar id="main-agent-search" label="Search" value={query} onChange={setQuery} placeholder="Name, code, or country" />
          ) : null}
          {session.principal?.platformRoles.includes("PLATFORM_ADMIN") ? (
            <AgentImportPanel kind="main-agent" compact onImported={load} />
          ) : null}
        </div>
      ) : null}
      {phase === "loading" ? <LoadingState label="Loading main agents." /> : null}
      {phase === "error" ? <ErrorState title="Main agents could not be loaded" detail={error} /> : null}
      {phase === "ready" && agents.length === 0 ? (
        <EmptyState title="No main agents yet" description="Create the first main agent when the platform company is ready to register a tenant." />
      ) : null}
      {phase === "ready" && agents.length > 0 && filtered.length === 0 ? (
        <EmptyState title="No matching agents" description="Try a different name, code, or country." />
      ) : null}
      {phase === "ready" && filtered.length > 0 ? (
        <DataTable
          caption="Main agents"
          columns={[
            { key: "code", header: "Code" },
            { key: "legalName", header: "Legal name" },
            { key: "country", header: "Country" },
            { key: "status", header: "Status" },
            { key: "invite", header: "Administrator invite" },
          ]}
          rows={filtered.map((agent) => {
            const funding = fundingPresentation(agent.fundingLabel);
            const invite = invitePresentation(agent.inviteState);
            return {
              id: agent.id,
              cells: {
                code: <Link href={`/platform/main-agents/${agent.id}`}>{agent.code}</Link>,
                legalName: (
                  <>
                    {agent.legalName}
                    {agent.status === "DRAFT" ? (
                      <>
                        {" "}
                        <Link href={onboardingHref("main-agent", agent.id)}>Complete onboarding</Link>
                      </>
                    ) : null}
                  </>
                ),
                country: agent.countryCode || "—",
                status: <StatusBadge tone={funding.tone}>{funding.text}</StatusBadge>,
                invite: <StatusBadge tone={invite.tone}>{invite.text}</StatusBadge>,
              },
            };
          })}
        />
      ) : null}
    </ListPage>
  );
}

function fundingPresentation(label: string): { text: string; tone: "neutral" | "success" | "warning" | "danger" } {
  if (label === "Suspended") {
    return { text: label, tone: "danger" };
  }
  if (label === "Draft") {
    return { text: label, tone: "neutral" };
  }
  if (label === "Active") {
    return { text: label, tone: "success" };
  }
  if (label.startsWith("Active")) {
    return { text: label, tone: "warning" };
  }
  return { text: label.length > 0 ? label : "Unknown", tone: "neutral" };
}

function invitePresentation(state: string): { text: string; tone: "neutral" | "success" | "warning" | "danger" | "info" } {
  if (state === "none") {
    return { text: "No invitation", tone: "neutral" };
  }
  if (state === "pending") {
    return { text: "Pending", tone: "warning" };
  }
  if (state === "sent") {
    return { text: "Sent", tone: "info" };
  }
  if (state === "failed") {
    return { text: "Failed", tone: "danger" };
  }
  if (state === "accepted") {
    return { text: "Accepted", tone: "success" };
  }
  return { text: "Unknown", tone: "neutral" };
}
