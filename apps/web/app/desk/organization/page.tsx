"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { canOpenOrganization } from "../../lib/staff-session";
import { useSession } from "../../lib/session";
import { Button, EmptyState, FormField, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { AccessDenied } from "../../ui/states";
import { entryPreview } from "../../ui/preview-principals";

type MainAgent = { id: string; code: string; name: string };
type Branch = { id: string; mainAgentId: string; mainAgentName: string; code: string; name: string };
type Operator = { membershipId: string; displayName: string; authUserId: string };

export default function OrganizationPage() {
  const session = useSession();
  const finance =
    session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true ||
    session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const mainAdmin = session.principal?.memberships.some((membership) => membership.role === "MAIN_ADMIN") === true;
  const branchAdminIds = [
    ...new Set(
      session.principal?.memberships
        .filter((membership) => membership.role === "BRANCH_ADMIN")
        .map((membership) => membership.subAgentId) ?? [],
    ),
  ];
  const [mainAgents, setMainAgents] = useState<MainAgent[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    if (!session.token) {
      return;
    }
    if (finance) {
      const listed = await apiRequest<{ mainAgents: MainAgent[] }>("/main-agents", session.token);
      if (!listed.ok) {
        setError(listed.error);
        return;
      }
      setMainAgents(listed.data.mainAgents);
    }
    if (mainAdmin) {
      const listed = await apiRequest<{ branches: Branch[] }>("/branches", session.token);
      if (!listed.ok) {
        setError(listed.error);
        return;
      }
      setBranches(listed.data.branches);
    }
    const people: Operator[] = [];
    for (const subAgentId of branchAdminIds) {
      const listed = await apiRequest<{ operators: Operator[] }>(
        `/branches/${subAgentId}/operators`,
        session.token,
      );
      if (!listed.ok) {
        setError(listed.error);
        return;
      }
      people.push(...listed.data.operators);
    }
    setOperators(people);
    setError("");
  }

  useEffect(() => {
    if (entryPreview) {
      return;
    }
    void load();
  }, [session.token, finance, mainAdmin, branchAdminIds.join("|")]);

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
    setNotice("Main agent created. That main admin can add sub-agents after signing in again.");
    event.currentTarget.reset();
    await session.refresh();
    await load();
  }

  async function createBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const created = await apiRequest<{ id: string }>("/branches", session.token, {
      method: "POST",
      body: JSON.stringify({
        mainAgentId: String(form.get("mainAgentId")),
        code: String(form.get("code")),
        name: String(form.get("name")),
      }),
    });
    if (!created.ok) {
      setError(created.error);
      return;
    }
    const seated = await apiRequest("/branch-administrators", session.token, {
      method: "POST",
      body: JSON.stringify({
        mainAgentId: String(form.get("mainAgentId")),
        subAgentId: created.data.id,
        authUserId: String(form.get("authUserId")),
        displayName: String(form.get("displayName")),
      }),
    });
    if (!seated.ok) {
      setError(seated.error);
      return;
    }
    setNotice("Sub-agent created. That branch admin can add operators after signing in again.");
    event.currentTarget.reset();
    await session.refresh();
    await load();
  }

  async function createOperator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const created = await apiRequest("/operators", session.token, {
      method: "POST",
      body: JSON.stringify({
        subAgentId: String(form.get("subAgentId")),
        authUserId: String(form.get("authUserId")),
        displayName: String(form.get("displayName")),
      }),
    });
    if (!created.ok) {
      setError(created.error);
      return;
    }
    setNotice("Operator added. They sign in with the email and password they chose.");
    event.currentTarget.reset();
    await load();
  }

  if (!canOpenOrganization(session.principal)) {
    return <AccessDenied />;
  }

  const mainAdminMemberships =
    session.principal?.memberships.filter((membership) => membership.role === "MAIN_ADMIN" || membership.role === "MAIN_AGENT_ADMIN") ?? [];

  return (
    <FormPage
      header={
        <PageHeader
          title="Organization"
          description="A superadmin creates a main agent and seats its main admin. That main admin creates sub-agents and seats a branch admin. That branch admin adds operators. None of these forms create cash, credit, or a Supabase password."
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
          {mainAgents.length === 0 ? <EmptyState title="No active main agents" description="Create a main agent and seat its administrator. This does not create cash or credit." /> : null}
          <ul>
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
              First branch code
              <input name="branchCode" required />
            </label>
            <label>
              First branch name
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
        <>
          <h2>Sub-agents</h2>
          {branches.length === 0 ? <EmptyState title="No active sub-agents" description="A sub-agent is a branch. Its cap limits use of the main agent's funding and does not create a separate balance." /> : null}
          <ul>
            {branches.map((branch) => (
              <li key={branch.id}>
                {branch.name} · {branch.code}
              </li>
            ))}
          </ul>
          <form className="ui-form" onSubmit={createBranch}>
            <FormField id="organization-main-agent" label="Main agent">
              <select id="organization-main-agent" name="mainAgentId" required defaultValue={branches[0]?.mainAgentId ?? mainAdminMemberships[0]?.mainAgentId ?? ""}>
                {mainAdminMemberships.map((membership) => (
                  <option key={membership.id} value={membership.mainAgentId}>
                    {branches.find((branch) => branch.mainAgentId === membership.mainAgentId)?.mainAgentName ??
                      mainAgents.find((agent) => agent.id === membership.mainAgentId)?.name ??
                      (membership.businessName || "Name unavailable")}
                  </option>
                ))}
              </select>
            </FormField>
            <label>
              Branch code
              <input name="code" required />
            </label>
            <label>
              Branch name
              <input name="name" required />
            </label>
            <label>
              Branch admin Auth user id
              <input name="authUserId" required />
            </label>
            <label>
              Branch admin name
              <input name="displayName" required />
            </label>
            <Button type="submit">Create sub-agent</Button>
          </form>
        </>
      ) : null}

      {branchAdminIds.length > 0 ? (
        <>
          <h2>Operators</h2>
          {operators.length === 0 ? <EmptyState title="No operators in your branches" description="An operator works in one branch. An optional cap limits that person and does not create money." /> : null}
          <ul>
            {operators.map((operator) => (
              <li key={operator.membershipId}>
                {operator.displayName} · {operator.authUserId}
              </li>
            ))}
          </ul>
          <form className="ui-form" onSubmit={createOperator}>
            <FormField id="organization-branch" label="Branch">
              <select id="organization-branch" name="subAgentId" required defaultValue={branchAdminIds[0]}>
                {branchAdminIds.map((subAgentId) => (
                  <option key={subAgentId} value={subAgentId}>
                    {branches.find((branch) => branch.id === subAgentId)?.name ??
                      session.principal?.memberships.find((membership) => membership.subAgentId === subAgentId)?.branchName ??
                      "Name unavailable"}
                  </option>
                ))}
              </select>
            </FormField>
            <label>
              Operator Auth user id
              <input name="authUserId" required />
            </label>
            <label>
              Operator name
              <input name="displayName" required />
            </label>
            <Button type="submit">Add operator</Button>
          </form>
        </>
      ) : null}
    </FormPage>
  );
}
