"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { countryOptions } from "../../../lib/countries";
import { useSession } from "../../../lib/session";
import { Button, EmptyState, FormField, FormTabs, InlineAlert, PageHeader, Select, StatusBadge } from "../../../ui/components";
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
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const countries = useMemo(() => countryOptions(), []);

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

  function beginEdit(): void {
    if (!agent) {
      return;
    }
    setDraft({
      legalName: agent.legalName,
      tradingName: agent.tradingName,
      registrationNumber: agent.registrationNumber,
      email: agent.email,
      phone: agent.phone,
      timezone: agent.timezone,
      addressLine1: agent.addressLine1,
      addressLine2: agent.addressLine2,
      locality: agent.locality,
      region: agent.region,
      postalCode: agent.postalCode,
      countryCode: agent.countryCode,
    });
    setError("");
    setEditing(true);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!agent || !draft) {
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<AgentDetail>(`/platform/main-agents/${agent.id}`, session.token, {
      method: "PATCH",
      body: JSON.stringify(draft),
    });
    setPending(false);
    if (!result.ok) {
      setError(
        result.error === "invalid_request"
          ? "Check the required details. Legal name, address, city, email, phone, timezone, and country are required."
          : "The agent details could not be saved.",
      );
      return;
    }
    setAgent(result.data);
    setEditing(false);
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
      {agent && tab === "Overview" && editing && draft ? (
        <form className="agent-edit" onSubmit={(event) => void saveProfile(event)}>
          <p className="agent-edit-code">Agent code {agent.code}</p>
          <FormField id="agent-legal-name" label="Legal name">
            <input id="agent-legal-name" value={draft.legalName} required onChange={(event) => setDraft({ ...draft, legalName: event.target.value })} />
          </FormField>
          <FormField id="agent-trading-name" label="Trading name">
            <input id="agent-trading-name" value={draft.tradingName} onChange={(event) => setDraft({ ...draft, tradingName: event.target.value })} />
          </FormField>
          <FormField id="agent-registration" label="Registration number">
            <input id="agent-registration" value={draft.registrationNumber} onChange={(event) => setDraft({ ...draft, registrationNumber: event.target.value })} />
          </FormField>
          <FormField id="agent-email" label="Email">
            <input id="agent-email" type="email" value={draft.email} required onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
          </FormField>
          <FormField id="agent-phone" label="Phone">
            <input id="agent-phone" value={draft.phone} required onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
          </FormField>
          <FormField id="agent-timezone" label="Timezone">
            <input id="agent-timezone" value={draft.timezone} required onChange={(event) => setDraft({ ...draft, timezone: event.target.value })} />
          </FormField>
          <FormField id="agent-address" label="Address">
            <input id="agent-address" value={draft.addressLine1} required onChange={(event) => setDraft({ ...draft, addressLine1: event.target.value })} />
          </FormField>
          <FormField id="agent-address-2" label="Address line 2">
            <input id="agent-address-2" value={draft.addressLine2} onChange={(event) => setDraft({ ...draft, addressLine2: event.target.value })} />
          </FormField>
          <FormField id="agent-city" label="City">
            <input id="agent-city" value={draft.locality} required onChange={(event) => setDraft({ ...draft, locality: event.target.value })} />
          </FormField>
          <FormField id="agent-region" label="Region">
            <input id="agent-region" value={draft.region} onChange={(event) => setDraft({ ...draft, region: event.target.value })} />
          </FormField>
          <FormField id="agent-postal" label="Postal code">
            <input id="agent-postal" value={draft.postalCode} onChange={(event) => setDraft({ ...draft, postalCode: event.target.value })} />
          </FormField>
          <FormField id="agent-country" label="Country">
            <Select id="agent-country" value={draft.countryCode} required onChange={(event) => setDraft({ ...draft, countryCode: event.target.value })}>
              <option value="">Choose a country</option>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </Select>
          </FormField>
          <div className="actions">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : "Save"}
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {agent && tab === "Overview" && !editing ? (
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
            <Button variant="secondary" disabled={pending} onClick={beginEdit}>
              Edit
            </Button>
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

type ProfileDraft = {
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
};
