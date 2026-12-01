"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, EmptyState, FormTabs, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { DetailPage } from "../../../ui/patterns";
import { statusTone } from "../../../ui/status";
import { FundingPanel } from "./funding-panel";
import { LegalProfilePanel } from "../../../legal/legal-profile-panel";

type AgentDetail = {
  id: string;
  code: string;
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  email: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  status: string;
  inviteState: string;
  fundingLabel: string;
  deliveryStatus?: string;
  administrators: Array<{ name: string; email: string; role: string; state: string }>;
  subAgents: Array<{ id: string; code: string; name: string; status: string }>;
  audit: Array<{ id: string; action: string; recordedAt: string }>;
};

const tabs = ["Overview", "Legal profile & documents", "Administrators", "Sub-Agents", "Funding", "Audit"] as const;

export default function MainAgentDetailPage() {
  const params = useParams<{ id: string }>();
  const session = useSession();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overview");
  const [legalStatus, setLegalStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function load(): Promise<void> {
    if (!session.token) {
      return;
    }
    const result = await apiRequest<AgentDetail>(`/platform/main-agents/${params.id}`, session.token);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setAgent(result.data);
    setError("");
    const legal = await apiRequest<{ legalSetupStatus: string }>(`/main-agents/${params.id}/legal-profile`, session.token);
    setLegalStatus(legal.ok ? legal.data.legalSetupStatus : "");
  }

  useEffect(() => {
    if (session.principal?.platformRoles.includes("PLATFORM_ADMIN")) {
      void load();
    }
  }, [session.token, session.principal, params.id]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("onboarding") === "1") {
      setTab("Legal profile & documents");
    }
  }, []);

  async function post(path: string): Promise<void> {
    setPending(true);
    setError("");
    const result = await apiRequest<AgentDetail>(path, session.token, { method: "POST" });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  const failed = agent?.administrators.some((person) => person.state.includes("FAILED")) === true;

  return (
    <DetailPage
      header={
        <PageHeader
          title={agent ? agent.legalName : "Main agent"}
          description={agent ? agent.fundingLabel : "Loading the main agent."}
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/main-agents">Main agents</Link>
              </li>
              <li aria-current="page">{agent ? agent.legalName : "Main agent"}</li>
            </ol>
          }
          action={agent ? <StatusBadge tone={statusTone(agent.fundingLabel)}>{agent.fundingLabel}</StatusBadge> : undefined}
        />
      }
    >
      <FormTabs label="Main agent" tabs={tabs.map((name) => ({ id: name, label: name }))} value={tab} onChange={(id) => setTab(id as (typeof tabs)[number])} />
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {tab === "Legal profile & documents" ? (
        <LegalProfilePanel token={session.token} path={`/main-agents/${params.id}/legal-setup`} kind="main" />
      ) : null}
      {agent && tab === "Overview" ? (
        <div>
          <p>
            {agent.code} · {agent.countryCode} · {agent.status}
            {legalStatus === "SETUP_REQUIRED" ? " · Setup required" : ""}
            {legalStatus === "COMPLETE" ? " · Legal profile complete" : ""}
          </p>
          <p>
            {agent.tradingName} {agent.registrationNumber}
          </p>
          <p>
            {agent.email} · {agent.phone} · {agent.timezone}
          </p>
          <p>
            {agent.addressLine1}
            {agent.addressLine2 ? `, ${agent.addressLine2}` : ""}, {agent.locality} {agent.region}{" "}
            {agent.postalCode}
          </p>
          <div className="actions">
            {agent.status !== "ACTIVE" ? (
              <Button disabled={pending} onClick={() => void post(`/platform/main-agents/${agent.id}/activation`)}>
                Activate
              </Button>
            ) : (
              <Button variant="secondary" disabled={pending} onClick={() => void post(`/platform/main-agents/${agent.id}/suspension`)}>
                Suspend
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {agent && tab === "Administrators" ? (
        <div>
          {agent.administrators.length === 0 ? <EmptyState title="No administrator invitation yet" description="Resend an invitation when a delivery is still pending or failed." /> : null}
          <ul className="plain">
            {agent.administrators.map((person) => (
              <li key={`${person.email}-${person.role}-${person.state}`}>
                {person.name || "Administrator"} · {person.email} · {person.role} · {person.state}
              </li>
            ))}
          </ul>
          {failed || agent.inviteState === "failed" || agent.inviteState === "pending" ? (
            <Button disabled={pending} onClick={() => void post(`/platform/main-agents/${agent.id}/invitation`)}>
              Resend invitation
            </Button>
          ) : null}
        </div>
      ) : null}
      {agent && tab === "Sub-Agents" ? (
        <div>
          {agent.subAgents.length === 0 ? <EmptyState title="No branches yet" description="Sub-agents are added by the main-agent administrator." /> : null}
          <ul className="plain">
            {agent.subAgents.map((branch) => (
              <li key={branch.id}>
                {branch.code} · {branch.name} · {branch.status}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {agent && tab === "Funding" ? (
        <FundingPanel
          token={session.token}
          mainAgentId={agent.id}
          finance={session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true}
          appUserId={session.principal?.appUserId ?? ""}
        />
      ) : null}
      {agent && tab === "Audit" ? (
        <ul className="plain">
          {agent.audit.length === 0 ? <li>No audit events yet.</li> : null}
          {agent.audit.map((event) => (
            <li key={event.id}>
              {event.action} · {event.recordedAt}
            </li>
          ))}
        </ul>
      ) : null}
    </DetailPage>
  );
}
