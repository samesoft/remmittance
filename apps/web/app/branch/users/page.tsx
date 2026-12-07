"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, DataTable, EmptyState, FormField, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { newAccountError, platformUsernameDomain } from "../../lib/staff-session";
import { roleLabel, staffError, StaffEditor } from "../../ui/staff-editor";
import { statusTone } from "../../ui/status";

function signInName(email: string): string {
  const value = email.trim().toLowerCase();
  const suffix = `@${platformUsernameDomain}`;
  return value.endsWith(suffix) ? value.slice(0, -suffix.length) : email;
}

type Staff = {
  name: string;
  email: string;
  role: string;
  membershipStatus: string;
  invitationStatus: string;
  membershipId: string;
};

type StaffList = {
  branchId: string;
  branchName: string;
  branchCode: string;
  staff: Staff[];
};

export default function BranchUsersPage() {
  const session = useSession();
  const [listed, setListed] = useState<StaffList | null>(null);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [link, setLink] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);
  const idempotency = useRef(crypto.randomUUID());

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  async function load(): Promise<void> {
    const result = await apiRequest<StaffList>("/branch/users", session.token, { headers: headers() });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setListed(result.data);
    setError("");
  }

  useEffect(() => {
    if (entryPreview) {
      const membership = session.principal?.memberships.find((item) => item.id === readMembershipId());
      setListed({
        branchId: membership?.subAgentId ?? "",
        branchName: membership?.branchName || "Name unavailable",
        branchCode: "",
        staff: [],
      });
      return;
    }
    if (session.token && readMembershipId()) {
      void load();
    }
  }, [session.token, session.principal]);

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (entryPreview) {
      setError("This preview does not create staff.");
      return;
    }
    const problem = newAccountError(username, password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<{ link: string | null; username: string; replay: boolean }>("/branch/users", session.token, {
      method: "POST",
      headers: { ...headers(), "idempotency-key": idempotency.current },
      body: JSON.stringify({ name, username: username.trim().toLowerCase(), password }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message || staffError(result.error));
      return;
    }
    idempotency.current = crypto.randomUUID();
    setReview(false);
    setName("");
    setUsername("");
    setPassword("");
    setConfirm("");
    if (result.data.link) {
      setLink(result.data.link);
      await navigator.clipboard.writeText(result.data.link).catch(() => undefined);
      setNotice("Paste this link into WhatsApp. Nothing was emailed. They open it and choose a new password.");
    } else {
      setNotice("This user was already created. Use Copy WhatsApp link on the row.");
    }
    await load();
  }

  async function copyUpdateLink(membershipId: string): Promise<void> {
    setPending(true);
    setError("");
    const result = await apiRequest<{ link: string }>(`/branch/users/${membershipId}/update-link`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message || staffError(result.error));
      return;
    }
    setLink(result.data.link);
    await navigator.clipboard.writeText(result.data.link).catch(() => undefined);
    setNotice("Paste this link into WhatsApp. Nothing was emailed. They open it and choose a new password. Copying again replaces this link.");
  }

  async function disable(membershipId: string): Promise<void> {
    setPending(true);
    setError("");
    const result = await apiRequest<{ id: string }>(`/branch/users/${membershipId}/disable`, session.token, {
      method: "POST",
      headers: headers(),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  async function saveName(input: { name: string }): Promise<void> {
    if (!editing?.membershipId) {
      return;
    }
    setPending(true);
    setNotice("");
    const result = await apiRequest<{ membershipId: string }>(`/branch/users/${editing.membershipId}`, session.token, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ name: input.name }),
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

  async function resetPassword(person: Staff): Promise<void> {
    setPending(true);
    setNotice("");
    setError("");
    const result = await apiRequest<{ sent: boolean }>(
      `/branch/users/${person.membershipId}/password-reset`,
      session.token,
      { method: "POST", headers: headers() },
    );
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
          title="Branch users"
          description={
            listed
              ? `${listed.branchName}${listed.branchCode ? ` (${listed.branchCode})` : ""}. This list is not customer transactions.`
              : "Staff in this branch. This list is not customer transactions."
          }
          action={
            <Button
              onClick={() => {
                idempotency.current = crypto.randomUUID();
                setReview(false);
                setName("");
                setUsername("");
                setPassword("");
                setConfirm("");
                setLink("");
              }}
            >
              Create user
            </Button>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {link ? (
        <div className="invite-link">
          <input readOnly value={link} onFocus={(event) => event.currentTarget.select()} aria-label="WhatsApp password link" />
        </div>
      ) : null}
      {listed && listed.staff.length === 0 ? (
        <EmptyState title="No staff yet" description="Create an operator with a username and password. An operator cap is optional and does not create money." />
      ) : null}
      {listed && listed.staff.length > 0 ? (
        <DataTable
          className="ui-users-table ui-branch-users"
          caption="Branch users"
          columns={[
            { key: "name", header: "Name" },
            { key: "username", header: "Username" },
            { key: "role", header: "Role" },
            { key: "membership", header: "Membership" },
            { key: "invitation", header: "Invitation" },
            { key: "actions", header: "Actions" },
          ]}
          rows={listed.staff.map((person) => ({
            id: `${person.membershipId}-${person.email}-${person.role}`,
            cells: {
              name: person.name,
              username: signInName(person.email),
              role: roleLabel(person.role),
              membership: <StatusBadge tone={statusTone(person.membershipStatus)}>{person.membershipStatus}</StatusBadge>,
              invitation: <StatusBadge tone={statusTone(person.invitationStatus)}>{person.invitationStatus}</StatusBadge>,
              actions: (
                <span className="ui-row-actions">
                  {person.role === "OPERATOR" && person.membershipId ? (
                    <Link href={`/branch/users/${person.membershipId}`}>Spending limit</Link>
                  ) : null}
                  {person.role === "OPERATOR" && person.membershipId ? (
                    <Button variant="secondary" disabled={pending} onClick={() => setEditing(person)}>
                      Edit
                    </Button>
                  ) : null}
                  {person.membershipId ? (
                    <Button variant="secondary" disabled={pending} onClick={() => void copyUpdateLink(person.membershipId)}>
                      Copy WhatsApp link
                    </Button>
                  ) : null}
                  {person.membershipId ? (
                    <Button variant="secondary" disabled={pending} onClick={() => void resetPassword(person)}>
                      Reset password
                    </Button>
                  ) : null}
                  {person.role === "OPERATOR" && person.membershipStatus === "ACTIVE" ? (
                    <Button variant="secondary" disabled={pending} onClick={() => void disable(person.membershipId)}>
                      Disable
                    </Button>
                  ) : null}
                </span>
              ),
            },
          }))}
        />
      ) : null}
      {editing ? (
        <StaffEditor
          name={editing.name}
          role={editing.role}
          canEditRole={false}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSave={(input) => void saveName(input)}
        />
      ) : null}
      <form
        className="ui-users-bar"
        onSubmit={(event) => {
          if (!review) {
            event.preventDefault();
            const problem = newAccountError(username, password, confirm);
            if (problem) {
              setError(problem);
              return;
            }
            if (event.currentTarget.reportValidity()) {
              setError("");
              setReview(true);
            }
            return;
          }
          void create(event);
        }}
      >
        {review ? (
          <p>
            {name} · {username.trim().toLowerCase()} · {listed?.branchName} · Operator
          </p>
        ) : (
          <>
            <FormField id="branch-user-name" label="Name" required>
              <input value={name} onChange={(event) => setName(event.target.value)} required />
            </FormField>
            <FormField id="branch-user-username" label="Username" required>
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" required />
            </FormField>
            <FormField id="branch-user-password" label="Password" required>
              <span className="ui-password">
                <input
                  id="branch-user-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  required
                />
                <Button type="button" variant="secondary" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? "Hide" : "Show"}
                </Button>
              </span>
            </FormField>
            <FormField id="branch-user-confirm" label="Confirm" required>
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                required
              />
            </FormField>
          </>
        )}
        {review ? (
          <Button variant="secondary" onClick={() => setReview(false)}>
            Back
          </Button>
        ) : null}
        <Button type="submit" pending={pending} disabled={pending}>
          {review ? "Create user" : "Review"}
        </Button>
      </form>
    </ListPage>
  );
}
