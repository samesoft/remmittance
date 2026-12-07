"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, formatMinor } from "../../../lib/api";
import { useCityCatalog } from "../../../lib/city-catalog";
import { useCountryCatalog, withSelectedCountry } from "../../../lib/country-catalog";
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
  signInState: string;
  fundingLabel: string;
  deletable: boolean;
  retainedTransfers: Array<{
    id: string;
    reference: string;
    status: string;
    amountMinor: string;
    currencyCode: string;
    createdAt: string;
  }>;
  retainedJournals: Array<{
    id: string;
    kind: string;
    currencyCode: string;
    postedAt: string;
    reference: string;
    amountMinor: string;
  }>;
  administrators: Array<{ name: string; username: string; role: string; state: string }>;
  subAgents: Array<{ id: string; code: string; name: string; status: string }>;
  audit: Array<{ id: string; action: string; recordedAt: string }>;
};

const tabs = ["Overview", "Legal profile & documents", "Administrators", "Sub-Agents", "Funding", "Audit"] as const;

export default function MainAgentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const session = useSession();
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overview");
  const [legalStatus, setLegalStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [access, setAccess] = useState({ name: "", username: "", password: "", confirm: "" });
  const [showPassword, setShowPassword] = useState(false);
  const countries = withSelectedCountry(useCountryCatalog(session.token), draft?.countryCode);
  const cityCatalog = useCityCatalog(session.token, draft?.countryCode ?? "");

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
    setAccess((current) => ({
      ...current,
      username: result.data.administrators[0]?.username ?? current.username,
    }));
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

  async function removeAgent(): Promise<void> {
    if (!agent) {
      return;
    }
    if (!window.confirm(`Delete ${agent.legalName}? It has no transfers, so the record and its sign-in will be removed.`)) {
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<{ id: string }>(`/platform/main-agents/${agent.id}`, session.token, { method: "DELETE" });
    setPending(false);
    if (!result.ok) {
      setError(
        result.status === 409
          ? "This agent has a transfer or a posted funding entry and cannot be deleted."
          : "The agent could not be deleted.",
      );
      return;
    }
    router.push("/platform/main-agents");
  }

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
    setInvalid(new Set());
    setEditing(true);
  }

  function clearInvalid(keys: string[]): void {
    setInvalid((current) => {
      if (keys.every((key) => !current.has(key))) {
        return current;
      }
      const next = new Set(current);
      for (const key of keys) {
        next.delete(key);
      }
      return next;
    });
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!agent || !draft) {
      return;
    }
    const selected = cityCatalog.cities.find((city) => sameCity(city.name, draft.locality));
    const gaps = new Set<string>();
    if (draft.legalName.trim().length === 0) {
      gaps.add("legalName");
    }
    if (draft.email.trim().length === 0) {
      gaps.add("email");
    }
    if (draft.phone.trim().length === 0) {
      gaps.add("phone");
    }
    if (draft.addressLine1.trim().length === 0) {
      gaps.add("addressLine1");
    }
    if (draft.countryCode.trim().length === 0) {
      gaps.add("countryCode");
    }
    if (!selected) {
      gaps.add("locality");
      gaps.add("timezone");
    }
    if (gaps.size > 0 || !selected) {
      setInvalid(gaps);
      setError("Check the required details. Legal name, address, city, email, phone, timezone, and country are required.");
      return;
    }
    setPending(true);
    setError("");
    setInvalid(new Set());
    const result = await apiRequest<AgentDetail>(`/platform/main-agents/${agent.id}`, session.token, {
      method: "PATCH",
      body: JSON.stringify({ ...draft, locality: selected.name, timezone: selected.timezone }),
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

  const hasAdministrator = (agent?.administrators.length ?? 0) > 0;

  async function saveAccess(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!agent) {
      return;
    }
    if (access.password.length < 8 || access.password !== access.confirm) {
      setError("Enter a temporary password of at least 8 characters, the same way in both fields.");
      return;
    }
    const username = access.username.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(username)) {
      setError("Enter a username using letters, numbers, and . _ -.");
      return;
    }
    if (!hasAdministrator && access.name.trim().length === 0) {
      setError("Enter the administrator name.");
      return;
    }
    if (access.password.toLowerCase() === username) {
      setError("The temporary password cannot match the username.");
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<AgentDetail>(`/platform/main-agents/${agent.id}/temporary-password`, session.token, {
      method: "POST",
      body: JSON.stringify(
        hasAdministrator
          ? { username, password: access.password }
          : { name: access.name.trim(), username, password: access.password },
      ),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.status === 409 ? "That username is already in use." : "The temporary password could not be saved.");
      return;
    }
    setAccess({
      name: "",
      username: result.data.administrators[0]?.username ?? username,
      password: "",
      confirm: "",
    });
    setShowPassword(false);
    setAgent(result.data);
  }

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
          <p className="agent-edit-note">Fields marked * are required. Trading name, registration number, address line 2, region, and postal code are optional.</p>
          <FormField id="agent-legal-name" label="Legal name" required error={invalid.has("legalName") ? "Required." : undefined}>
            <input
              id="agent-legal-name"
              value={draft.legalName}
              onChange={(event) => {
                setDraft({ ...draft, legalName: event.target.value });
                clearInvalid(["legalName"]);
              }}
            />
          </FormField>
          <FormField id="agent-trading-name" label="Trading name" optional>
            <input id="agent-trading-name" value={draft.tradingName} onChange={(event) => setDraft({ ...draft, tradingName: event.target.value })} />
          </FormField>
          <FormField id="agent-registration" label="Registration number" optional>
            <input id="agent-registration" value={draft.registrationNumber} onChange={(event) => setDraft({ ...draft, registrationNumber: event.target.value })} />
          </FormField>
          <FormField id="agent-email" label="Email" required error={invalid.has("email") ? "Required." : undefined}>
            <input
              id="agent-email"
              type="email"
              value={draft.email}
              onChange={(event) => {
                setDraft({ ...draft, email: event.target.value });
                clearInvalid(["email"]);
              }}
            />
          </FormField>
          <FormField id="agent-phone" label="Phone" required error={invalid.has("phone") ? "Required." : undefined}>
            <input
              id="agent-phone"
              value={draft.phone}
              onChange={(event) => {
                setDraft({ ...draft, phone: event.target.value });
                clearInvalid(["phone"]);
              }}
            />
          </FormField>
          <FormField id="agent-address" label="Address" required error={invalid.has("addressLine1") ? "Required." : undefined}>
            <input
              id="agent-address"
              value={draft.addressLine1}
              onChange={(event) => {
                setDraft({ ...draft, addressLine1: event.target.value });
                clearInvalid(["addressLine1"]);
              }}
            />
          </FormField>
          <FormField id="agent-country" label="Country" required error={invalid.has("countryCode") ? "Required." : undefined}>
            <Select
              id="agent-country"
              value={draft.countryCode}
              onChange={(event) => {
                setDraft({ ...draft, countryCode: event.target.value, locality: "", timezone: "" });
                clearInvalid(["countryCode", "locality", "timezone"]);
              }}
            >
              <option value="">Choose a country</option>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="agent-city"
            label="City"
            required
            hint={cityHint(draft.countryCode, cityCatalog.ready, cityCatalog.cities.length)}
            error={invalid.has("locality") ? "Required." : undefined}
          >
            <Select
              id="agent-city"
              value={selectedCity(cityCatalog.cities, draft.locality)?.name ?? ""}
              disabled={!draft.countryCode || !cityCatalog.ready}
              onChange={(event) => {
                const city = cityCatalog.cities.find((item) => item.name === event.target.value);
                setDraft({ ...draft, locality: city?.name ?? "", timezone: city?.timezone ?? "" });
                clearInvalid(["locality", "timezone"]);
              }}
            >
              <option value="">{draft.countryCode ? (cityCatalog.ready ? "Choose a city" : "Loading cities") : "Choose a country first"}</option>
              {cityCatalog.cities.map((city) => (
                <option key={city.id} value={city.name}>
                  {city.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            id="agent-timezone"
            label="Timezone"
            required
            hint="Filled from the selected city."
            error={invalid.has("timezone") ? "Required. Choose a city." : undefined}
          >
            <input id="agent-timezone" value={selectedCity(cityCatalog.cities, draft.locality)?.timezone ?? ""} readOnly placeholder="Choose a city" />
          </FormField>
          <FormField id="agent-region" label="Region" optional>
            <input id="agent-region" value={draft.region} onChange={(event) => setDraft({ ...draft, region: event.target.value })} />
          </FormField>
          <FormField id="agent-address-2" label="Address line 2" optional>
            <input id="agent-address-2" value={draft.addressLine2} onChange={(event) => setDraft({ ...draft, addressLine2: event.target.value })} />
          </FormField>
          <FormField id="agent-postal" label="Postal code" optional>
            <input id="agent-postal" value={draft.postalCode} onChange={(event) => setDraft({ ...draft, postalCode: event.target.value })} />
          </FormField>
          <div className="actions">
            <Button type="submit" pending={pending} disabled={pending}>
              {pending ? "Saving..." : "Save"}
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setError("");
                setInvalid(new Set());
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
            {agent.deletable ? (
              <Button variant="secondary" disabled={pending} onClick={() => void removeAgent()}>
                Delete
              </Button>
            ) : null}
          </div>
          {agent.deletable ? null : <RetainedActivity agent={agent} />}
        </div>
      ) : null}
      {agent && tab === "Administrators" ? (
        <div>
          {agent.administrators.length === 0 ? (
            <EmptyState title="No sign-in yet" description="Create a username and a temporary password. Nothing is emailed." />
          ) : null}
          <ul className="plain">
            {agent.administrators.map((person) => (
              <li key={`${person.username}-${person.role}`}>
                {person.name || "Administrator"} · {person.username} · {person.role} · {person.state}
              </li>
            ))}
          </ul>
          <form onSubmit={(event) => void saveAccess(event)}>
            {hasAdministrator ? null : (
              <FormField id="access-name" label="Administrator name" required>
                <input id="access-name" value={access.name} onChange={(event) => setAccess({ ...access, name: event.target.value })} autoComplete="name" />
              </FormField>
            )}
            <FormField id="access-username" label="Username" required hint={hasAdministrator ? "This is the current sign-in username. Saving replaces it." : undefined}>
              <input id="access-username" value={access.username} onChange={(event) => setAccess({ ...access, username: event.target.value.toLowerCase() })} autoComplete="off" required />
            </FormField>
            <FormField id="access-password" label="Temporary password" required>
              <span className="ui-password">
                <input id="access-password" type={showPassword ? "text" : "password"} value={access.password} onChange={(event) => setAccess({ ...access, password: event.target.value })} autoComplete="new-password" required />
                <Button type="button" variant="secondary" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? "Hide" : "Show"}
                </Button>
              </span>
            </FormField>
            <FormField id="access-confirm" label="Confirm temporary password" required>
              <input id="access-confirm" type={showPassword ? "text" : "password"} value={access.confirm} onChange={(event) => setAccess({ ...access, confirm: event.target.value })} autoComplete="new-password" required />
            </FormField>
            <Button pending={pending} disabled={pending} type="submit">
              {pending ? "Saving..." : hasAdministrator ? "Save sign-in" : "Create sign-in"}
            </Button>
          </form>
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

const journalLabels: Record<string, string> = {
  PREPAID_TOPUP: "Prepaid top-up",
  TRANSFER_DEBIT: "Transfer debit",
  CREDIT_DRAW: "Credit draw",
  CREDIT_REPAYMENT: "Credit repayment",
  HOLD_PLACE: "Hold",
  HOLD_RELEASE: "Hold release",
  FEE: "Fee",
  REVERSAL: "Reversal",
};

function RetainedActivity({ agent }: { agent: AgentDetail }) {
  const transfers = agent.retainedTransfers ?? [];
  const journals = agent.retainedJournals ?? [];
  return (
    <div>
      <p>These records are on this agent, so it stays.</p>
      <ul className="plain">
        {transfers.map((transfer) => (
          <li key={transfer.id}>
            Transfer {transfer.reference} · {transfer.status} · {formatMinor(Number(transfer.amountMinor), transfer.currencyCode)} ·{" "}
            {transfer.createdAt.slice(0, 10)}
          </li>
        ))}
        {journals.map((entry) => (
          <li key={entry.id}>
            {journalLabels[entry.kind] ?? entry.kind}
            {entry.reference ? ` ${entry.reference}` : ""} · {entry.currencyCode}
            {entry.amountMinor ? ` · ${formatMinor(Number(entry.amountMinor), entry.currencyCode)}` : ""} · {entry.postedAt.slice(0, 10)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function sameCity(left: string, right: string): boolean {
  return left.trim().replace(/\s+/g, " ").toLowerCase() === right.trim().replace(/\s+/g, " ").toLowerCase();
}

function selectedCity(cities: Array<{ name: string; timezone: string }>, locality: string): { name: string; timezone: string } | undefined {
  return cities.find((city) => sameCity(city.name, locality));
}

function cityHint(countryCode: string, ready: boolean, count: number): string {
  if (!countryCode) {
    return "Choose a country first. The list is the cities saved for that country.";
  }
  if (!ready) {
    return "Loading the cities saved for this country.";
  }
  if (count === 0) {
    return "No city is listed for this country.";
  }
  return "Cities saved for this country. Choosing one fills the timezone.";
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
