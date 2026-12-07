"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId, subscribeMembership } from "../../lib/workspace";
import { AgentTemplateActions } from "../../ui/agent-template-actions";
import { AgentImportPanel } from "../../ui/agent-import-panel";
import { Button, ButtonLink, DataTable, EmptyState, FilterBar, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { entryPreview } from "../../ui/preview-principals";
import { branchStatusLabel, filterBranches, signInLabel } from "./branch-directory";

type Branch = {
  id: string;
  code: string;
  name: string;
  status: string;
  invitationStatus: string;
  signInState?: string;
};

type BranchList = {
  mainAgentName: string;
  branches: Branch[];
};

type Phase = "loading" | "ready" | "error";

export default function SubAgentsPage() {
  const session = useSession();
  const importButtonRef = useRef<HTMLButtonElement>(null);
  const listedFor = useRef("");
  const [listed, setListed] = useState<BranchList | null>(null);
  const [membershipId, setMembershipId] = useState("");
  const [membershipReady, setMembershipReady] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [phase, setPhase] = useState<Phase>(entryPreview ? "ready" : "loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const sync = () => {
      setMembershipId(readMembershipId());
      setMembershipReady(true);
    };
    sync();
    return subscribeMembership(sync);
  }, []);

  useEffect(() => {
    setQuery("");
    setStatus("");
  }, [membershipId]);

  useEffect(() => {
    const created = new URLSearchParams(window.location.search).get("created");
    if (created === "signin") {
      setNotice("Branch saved. The administrator signs in with the username and must change the temporary password. No invitation was sent.");
    } else if (created === "pending") {
      setNotice("Branch saved. The administrator invitation is still pending delivery.");
    } else if (created === "sent") {
      setNotice("Branch saved and the administrator invitation was sent.");
    }
  }, []);

  useEffect(() => {
    if (entryPreview) {
      const membership = session.principal?.memberships.find((item) => item.id === membershipId);
      setListed({
        mainAgentName: membership?.businessName || "Name unavailable",
        branches: [],
      });
      setPhase("ready");
      return;
    }
    if (!membershipReady || !session.token) {
      return;
    }
    if (!membershipId) {
      setListed(null);
      setPhase("error");
      return;
    }
    let cancel = false;
    if (listedFor.current !== membershipId) {
      setListed(null);
      setPhase("loading");
    }
    void apiRequest<BranchList>("/agent/sub-agents", session.token, {
      headers: { "x-membership-id": membershipId },
    }).then((result) => {
      if (cancel) {
        return;
      }
      if (result.ok) {
        listedFor.current = membershipId;
        setListed(result.data);
        setPhase("ready");
        return;
      }
      if (listedFor.current !== membershipId) {
        setListed(null);
      }
      setPhase("error");
    });
    return () => {
      cancel = true;
    };
  }, [session.token, session.principal, membershipId, membershipReady, reloadKey]);

  const branches = listed?.branches ?? [];
  const filtered = filterBranches(branches, query, status);
  const filtersActive = query.trim().length > 0 || status.length > 0;
  const membership = session.principal?.memberships.find((item) => item.id === membershipId);
  const agentName = (phase === "ready" ? listed?.mainAgentName : "") || membership?.businessName || "this main agent";

  function clearFilters(): void {
    setQuery("");
    setStatus("");
  }

  function closeImport(): void {
    setImportOpen(false);
    requestAnimationFrame(() => importButtonRef.current?.focus());
  }

  return (
    <section className="agent-directory branch-directory">
      <PageHeader
        title="Sub-agents"
        description={`Manage branches for ${agentName}.`}
        action={
          <div className="ui-page-action">
            <Button
              ref={importButtonRef}
              variant="secondary"
              aria-haspopup="dialog"
              aria-expanded={importOpen}
              onClick={() => setImportOpen(true)}
            >
              Import Excel
            </Button>
            <ButtonLink href="/agent/sub-agents/new">+ Create sub-agent</ButtonLink>
          </div>
        }
      />
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      <div className="agent-panel" aria-busy={phase === "loading"}>
        {phase === "ready" && branches.length > 0 ? (
          <div className="agent-filters">
            <FilterBar
              id="branch-search"
              label="Search"
              value={query}
              onChange={setQuery}
              placeholder="Search by branch name or code…"
            />
            <label className="branch-status-filter" htmlFor="branch-status">
              Branch status
              <select id="branch-status" value={status} onChange={(event) => setStatus(event.target.value)}>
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
            <p>The branch directory could not be loaded.</p>
            <Button
              variant="secondary"
              onClick={() => {
                listedFor.current = "";
                setMembershipId(readMembershipId());
                setReloadKey((key) => key + 1);
              }}
            >
              Retry
            </Button>
          </div>
        ) : null}
        {phase === "ready" && branches.length === 0 ? (
          <EmptyState
            title="No branches yet"
            description="A sub-agent is a branch under this main agent. Give each branch part of the credit this main agent was given. Those shares together cannot exceed that credit, and a share does not create a separate balance."
          />
        ) : null}
        {phase === "ready" && branches.length > 0 && filtered.length === 0 ? (
          <div className="agent-note">
            <p>No branches match this search.</p>
            <Button variant="secondary" onClick={clearFilters} disabled={!filtersActive}>
              Clear filters
            </Button>
          </div>
        ) : null}
        {phase === "ready" && filtered.length > 0 ? (
          <DataTable
            className="agent-table"
            caption="Sub-agents"
            columns={[
              { key: "name", header: "Branch" },
              { key: "status", header: "Branch status", label: "Branch status" },
              { key: "invite", header: "Sign-in", label: "Sign-in" },
              { key: "view", header: "View", priority: "secondary" },
            ]}
            rows={filtered.map((branch) => {
              const branchStatus = branchStatusLabel(branch.status);
              const invite = signInLabel(branch.signInState);
              return {
                id: branch.id,
                cells: {
                  name: (
                    <div>
                      <Link href={`/agent/sub-agents/${branch.id}`}>
                        <strong>{branch.name}</strong>
                      </Link>
                      <span className="agent-code">Code: {branch.code}</span>
                    </div>
                  ),
                  status: <StatusBadge tone={branchStatus.tone}>{branchStatus.text}</StatusBadge>,
                  invite: <StatusBadge tone={invite.tone}>{invite.text}</StatusBadge>,
                  view: <Link href={`/agent/sub-agents/${branch.id}`}>View</Link>,
                },
              };
            })}
          />
        ) : null}
      </div>
      {importOpen ? (
        <ImportDrawer wide={reviewing} onClose={closeImport}>
          <AgentImportPanel
            key={membershipId}
            kind="sub-agent"
            titleId="import-excel-title"
            destination={agentName}
            beforeFile={<AgentTemplateActions kind="sub-agent" />}
            onReview={setReviewing}
            onImported={() => setReloadKey((key) => key + 1)}
          />
        </ImportDrawer>
      ) : null}
    </section>
  );
}

function ImportDrawer({
  wide,
  onClose,
  children,
}: {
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
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      dialog.dataset.ignoreClose = "true";
      if (dialog.open) {
        dialog.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={wide ? "agent-drawer is-side is-wide" : "agent-drawer is-side"}
      aria-labelledby="import-excel-title"
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (dialog.dataset.ignoreClose === "true") {
          delete dialog.dataset.ignoreClose;
          return;
        }
        onClose();
      }}
    >
      {children}
      <form method="dialog">
        <Button type="submit" variant="secondary">
          Close
        </Button>
      </form>
    </dialog>
  );
}

function DirectorySkeleton() {
  return (
    <div role="status" aria-label="Loading branches.">
      <p className="ui-loading">Loading branches.</p>
      <table className="ui-table agent-skeleton-table">
        <thead>
          <tr>
            <th>Branch</th>
            <th>Branch status</th>
            <th>Administrator invite</th>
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
                <span className="agent-skeleton agent-skeleton-short" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
