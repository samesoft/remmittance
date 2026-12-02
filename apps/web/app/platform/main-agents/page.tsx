"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { AgentTemplateActions } from "../../ui/agent-template-actions";
import { AgentImportPanel } from "../../ui/agent-import-panel";
import { Button, ButtonLink, DataTable, EmptyState, FilterBar, PageHeader, StatusBadge } from "../../ui/components";

type AgentRow = {
  id: string;
  code: string;
  legalName: string;
  countryCode: string;
  locality: string;
  status: string;
  inviteState: string;
};

type Phase = "loading" | "ready" | "error" | "denied" | "expired";

const preview = process.env.NEXT_PUBLIC_ENTRY_PREVIEW === "demo";
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

export default function MainAgentsPage() {
  const session = useSession();
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("");
  const [phase, setPhase] = useState<Phase>(preview ? "ready" : "loading");
  const [importOpen, setImportOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  function load(): void {
    if (preview) {
      setPhase("ready");
      return;
    }
    if (!session.token) {
      setPhase("expired");
      return;
    }
    if (!admin) {
      setPhase("denied");
      return;
    }
    setPhase("loading");
    void apiRequest<{ mainAgents: AgentRow[] }>("/platform/main-agents", session.token).then((result) => {
      if (result.ok) {
        setAgents(result.data.mainAgents);
        setPhase("ready");
        return;
      }
      if (result.status === 401) {
        setPhase("expired");
        return;
      }
      if (result.status === 403) {
        setPhase("denied");
        return;
      }
      setPhase("error");
    });
  }

  useEffect(() => {
    load();
  }, [session.token, admin]);

  const countries = useMemo(() => {
    const codes = [...new Set(agents.map((agent) => agent.countryCode).filter((code) => code.length > 0))];
    return codes
      .map((code) => ({ code, name: countryName(code) }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [agents]);

  const cities = useMemo(() => {
    const source = country.length === 0 ? agents : agents.filter((agent) => agent.countryCode === country);
    return [...new Set(source.map((agent) => cityOf(agent)).filter((value) => value.length > 0))].sort((left, right) =>
      left.localeCompare(right),
    );
  }, [agents, country]);

  const filtered = agents.filter((agent) => {
    const needle = query.trim().toLowerCase();
    const matchesQuery =
      needle.length === 0 ||
      agent.legalName.toLowerCase().includes(needle) ||
      agent.code.toLowerCase().includes(needle);
    const matchesCountry = country.length === 0 || agent.countryCode === country;
    const matchesCity = city.length === 0 || cityOf(agent) === city;
    const matchesStatus = status.length === 0 || agent.status === status;
    return matchesQuery && matchesCountry && matchesCity && matchesStatus;
  });
  const filtersActive = query.trim().length > 0 || country.length > 0 || city.length > 0 || status.length > 0;

  function clearFilters(): void {
    setQuery("");
    setCountry("");
    setCity("");
    setStatus("");
  }

  return (
    <section className="agent-directory">
      <PageHeader
        title="Main agents"
        description="Manage registered agent businesses and their administrators."
        breadcrumb={
          <ol>
            <li>
              <Link href="/platform/company">Platform</Link>
            </li>
            <li aria-current="page">Main agents</li>
          </ol>
        }
        action={
          admin ? (
            <div className="ui-page-action">
              <Button variant="secondary" onClick={() => setImportOpen(true)}>
                Import Excel
              </Button>
              <ButtonLink href="/platform/main-agents/new">+ Create main agent</ButtonLink>
            </div>
          ) : null
        }
      />
      <div className="agent-panel" aria-busy={phase === "loading"}>
        {phase === "ready" && agents.length > 0 ? (
          <div className="agent-filters">
            <FilterBar id="main-agent-search" label="Search" value={query} onChange={setQuery} placeholder="Agent name or code" />
            <label htmlFor="main-agent-country">
              Country
              <select
                id="main-agent-country"
                value={country}
                onChange={(event) => {
                  setCountry(event.target.value);
                  setCity("");
                }}
              >
                <option value="">All countries</option>
                {countries.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="main-agent-city">
              City
              <select id="main-agent-city" value={city} onChange={(event) => setCity(event.target.value)}>
                <option value="">All cities</option>
                {cities.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="main-agent-status">
              Status
              <select id="main-agent-status" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
              </select>
            </label>
          </div>
        ) : null}
        {phase === "loading" ? <DirectorySkeleton /> : null}
        {phase === "error" ? (
          <div className="agent-note" role="alert">
            <p>The agent directory could not be loaded.</p>
            <Button variant="secondary" onClick={load}>
              Retry
            </Button>
          </div>
        ) : null}
        {phase === "expired" ? (
          <div className="agent-note" role="alert">
            <p>Your session has expired. Sign in again to view main agents.</p>
            <Button variant="secondary" onClick={session.signOut}>
              Sign in
            </Button>
          </div>
        ) : null}
        {phase === "denied" ? (
          <div className="agent-note">
            <p>A platform administrator can view this directory. Signing in again with the same access will not open it.</p>
          </div>
        ) : null}
        {phase === "ready" && agents.length === 0 ? (
          <EmptyState
            title="No agents yet"
            description="Create the first main agent to register an agent business and invite its administrator."
          />
        ) : null}
        {phase === "ready" && agents.length > 0 && filtered.length === 0 ? (
          <div className="agent-note">
            <p>No agents match this search.</p>
            <Button variant="secondary" onClick={clearFilters} disabled={!filtersActive}>
              Clear filters
            </Button>
          </div>
        ) : null}
        {phase === "ready" && filtered.length > 0 ? (
          <DataTable
            className="agent-table"
            caption="Main agents"
            columns={[
              { key: "name", header: "Legal name" },
              { key: "city", header: "City", priority: "secondary" },
              { key: "country", header: "Country", priority: "secondary" },
              { key: "status", header: "Status" },
              { key: "invite", header: "Invitation", priority: "secondary" },
              { key: "view", header: "View" },
            ]}
            rows={filtered.map((agent) => {
              const agentStatus = statusPresentation(agent.status);
              const invite = invitePresentation(agent.inviteState);
              const place = cityOf(agent).length > 0 ? cityOf(agent) : "Not set";
              return {
                id: agent.id,
                cells: {
                  name: (
                    <div>
                      <strong>{agent.legalName}</strong>
                      <span className="agent-code">{agent.code}</span>
                      <div className="agent-more">
                        <p>City: {place}</p>
                        <p>Country: {countryName(agent.countryCode)}</p>
                        <p>Invitation: {invite.text}</p>
                      </div>
                    </div>
                  ),
                  city: place,
                  country: countryName(agent.countryCode),
                  status: <StatusBadge tone={agentStatus.tone}>{agentStatus.text}</StatusBadge>,
                  invite: <StatusBadge tone={invite.tone}>{invite.text}</StatusBadge>,
                  view: <Link href={`/platform/main-agents/${agent.id}`}>View</Link>,
                },
              };
            })}
          />
        ) : null}
      </div>
      {admin && importOpen ? (
        <ImportDrawer open wide={reviewing} onClose={() => setImportOpen(false)}>
          <AgentTemplateActions kind="main-agent" />
          <AgentImportPanel
            kind="main-agent"
            titleId="import-excel-title"
            onReview={setReviewing}
            onImported={() => {
              setImportOpen(false);
              load();
            }}
          />
          <Button variant="secondary" onClick={() => setImportOpen(false)}>
            Close
          </Button>
        </ImportDrawer>
      ) : null}
    </section>
  );
}

function ImportDrawer({
  open,
  wide,
  onClose,
  children,
}: {
  open: boolean;
  wide: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    }
    if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={wide ? "agent-drawer is-wide" : "agent-drawer"}
      aria-labelledby="import-excel-title"
      onClose={onClose}
    >
      {children}
    </dialog>
  );
}

function DirectorySkeleton() {
  return (
    <div role="status" aria-label="Loading main agents.">
      <table className="ui-table agent-skeleton-table">
        <thead>
          <tr>
            <th>Legal name</th>
            <th>City</th>
            <th>Country</th>
            <th>Status</th>
            <th>Invitation</th>
            <th>View</th>
          </tr>
        </thead>
        <tbody>
          {["one", "two", "three", "four"].map((row) => (
            <tr key={row}>
              <td>
                <span className="agent-skeleton agent-skeleton-name" />
              </td>
              <td>
                <span className="agent-skeleton" />
              </td>
              <td>
                <span className="agent-skeleton" />
              </td>
              <td>
                <span className="agent-skeleton" />
              </td>
              <td>
                <span className="agent-skeleton" />
              </td>
              <td>
                <span className="agent-skeleton agent-skeleton-short" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function countryName(code: string): string {
  if (code.length !== 2) {
    return "Not set";
  }
  return regionNames.of(code) ?? code;
}

function cityOf(agent: AgentRow): string {
  return (agent.locality ?? "").trim();
}

function statusPresentation(status: string): { text: string; tone: "neutral" | "success" | "danger" } {
  if (status === "ACTIVE") {
    return { text: "Active", tone: "success" };
  }
  if (status === "SUSPENDED") {
    return { text: "Suspended", tone: "danger" };
  }
  if (status === "DRAFT") {
    return { text: "Draft", tone: "neutral" };
  }
  return { text: "Unknown", tone: "neutral" };
}

function invitePresentation(state: string): { text: string; tone: "neutral" | "success" | "warning" | "danger" | "info" } {
  if (state === "pending") {
    return { text: "Invitation pending", tone: "warning" };
  }
  if (state === "sent") {
    return { text: "Invitation sent", tone: "info" };
  }
  if (state === "failed") {
    return { text: "Invitation failed", tone: "danger" };
  }
  if (state === "accepted") {
    return { text: "Invitation accepted", tone: "success" };
  }
  return { text: "No invitation", tone: "neutral" };
}
