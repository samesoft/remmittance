"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { LoadingState } from "../../ui/states";
import { roleLabel, staffError, StaffEditor } from "../../ui/staff-editor";
import { statusTone } from "../../ui/status";

function usernameFrom(email: string): string {
  const local = email.trim().split("@")[0] ?? "";
  return local.trim();
}

type UserRow = {
  membershipId: string;
  name: string;
  email: string;
  role: string;
  branchName: string;
  branchCode: string;
  membershipStatus: string;
  invitationStatus: string;
  self: boolean;
};

export default function AgentUsersPage() {
  const session = useSession();
  const [users, setUsers] = useState<UserRow[] | null>(entryPreview ? [] : null);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  async function load(): Promise<void> {
    const result = await apiRequest<{ users: UserRow[] }>("/agent/users", session.token, { headers: headers() });
    if (!result.ok) {
      setError(staffError(result.error));
      setUsers((current) => current ?? []);
      return;
    }
    setUsers(result.data.users);
    setError("");
  }

  useEffect(() => {
    if (entryPreview || !session.token || !readMembershipId()) {
      setUsers([]);
      return;
    }
    void load();
  }, [session.token, session.principal]);

  async function save(input: { name: string; role?: string }): Promise<void> {
    if (!editing?.membershipId) {
      return;
    }
    setPending(true);
    setNotice("");
    const result = await apiRequest<{ membershipId: string }>(`/agent/users/${editing.membershipId}`, session.token, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify(input),
    });
    setPending(false);
    if (!result.ok) {
      setError(staffError(result.error));
      return;
    }
    setEditing(null);
    setError("");
    await load();
  }

  async function resetPassword(person: UserRow): Promise<void> {
    setPending(true);
    setNotice("");
    setError("");
    const result = await apiRequest<{ sent: boolean }>(`/agent/users/${person.membershipId}/password-reset`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!result.ok) {
      setError(staffError(result.error));
      return;
    }
    setNotice(`A password reset email was sent to ${person.email || "that user"}.`);
  }

  return (
    <ListPage
      className="ui-list-compact ui-users-page"
      header={
        <PageHeader
          title="Users"
          description="Staff in this main agent. This list is not customer transactions. A password reset is emailed, and the new password is not entered here."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {users === null ? <LoadingState label="Loading users." /> : null}
      {users && users.length === 0 && !error ? (
        <EmptyState title="No users yet" description="Users appear here after a branch invitation is sent." />
      ) : null}
      {users && users.length > 0 ? (
        <DataTable
          className="ui-users-table ui-agent-users"
          caption="Users"
          columns={[
            { key: "name", header: "Name" },
            { key: "username", header: "Username" },
            { key: "email", header: "Email" },
            { key: "role", header: "Role" },
            { key: "branch", header: "Branch" },
            { key: "membership", header: "Membership" },
            { key: "actions", header: "Actions" },
          ]}
          rows={users.map((person) => ({
            id: `${person.membershipId}-${person.email}-${person.role}-${person.branchCode}`,
            cells: {
              name: person.name,
              username: usernameFrom(person.email),
              email: person.email,
              role: roleLabel(person.role),
              branch: person.branchCode ? `${person.branchName} (${person.branchCode})` : person.branchName,
              membership: <StatusBadge tone={statusTone(person.membershipStatus)}>{person.membershipStatus}</StatusBadge>,
              actions: person.membershipId ? (
                <span className="ui-row-actions">
                  <Button variant="secondary" disabled={pending} onClick={() => setEditing(person)}>
                    Edit
                  </Button>
                  <Button variant="secondary" disabled={pending} onClick={() => void resetPassword(person)}>
                    Reset password
                  </Button>
                </span>
              ) : null,
            },
          }))}
        />
      ) : null}
      {editing ? (
        <StaffEditor
          name={editing.name}
          role={editing.role}
          canEditRole={!editing.self && editing.role !== "DOCUMENT_REVIEWER"}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSave={(input) => void save(input)}
        />
      ) : null}
    </ListPage>
  );
}
