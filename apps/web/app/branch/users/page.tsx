"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { statusTone } from "../../ui/status";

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
  const [email, setEmail] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const idempotency = useRef("");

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
      setError("This preview does not invite staff.");
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<{ deliveryStatus: string }>("/branch/users", session.token, {
      method: "POST",
      headers: { ...headers(), "idempotency-key": idempotency.current },
      body: JSON.stringify({ name, email }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setReview(false);
    setName("");
    setEmail("");
    await load();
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

  return (
    <ListPage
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
                setEmail("");
              }}
            >
              Create user
            </Button>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {listed && listed.staff.length === 0 ? (
        <EmptyState title="No staff yet" description="Invite an operator for this branch. An operator cap is optional and does not create money." />
      ) : null}
      {listed && listed.staff.length > 0 ? (
        <DataTable
          caption="Branch users"
          columns={[
            { key: "name", header: "Name" },
            { key: "email", header: "Email" },
            { key: "role", header: "Role" },
            { key: "membership", header: "Membership" },
            { key: "invitation", header: "Invitation" },
            { key: "actions", header: "Actions" },
          ]}
          rows={listed.staff.map((person) => ({
            id: `${person.membershipId}-${person.email}-${person.role}`,
            cells: {
              name: person.name,
              email: person.email,
              role: person.role,
              membership: <StatusBadge tone={statusTone(person.membershipStatus)}>{person.membershipStatus}</StatusBadge>,
              invitation: <StatusBadge tone={statusTone(person.invitationStatus)}>{person.invitationStatus}</StatusBadge>,
              actions: (
                <>
                  {person.role === "OPERATOR" && person.membershipId ? (
                    <Link href={`/branch/users/${person.membershipId}`}>Spending limit</Link>
                  ) : null}{" "}
                  {person.role === "OPERATOR" && person.membershipStatus === "ACTIVE" ? (
                    <Button variant="secondary" disabled={pending} onClick={() => void disable(person.membershipId)}>
                      Disable
                    </Button>
                  ) : null}
                </>
              ),
            },
          }))}
        />
      ) : null}
      <form className="ui-form"
        onSubmit={(event) => {
          if (!review) {
            event.preventDefault();
            if (event.currentTarget.reportValidity()) {
              setReview(true);
            }
            return;
          }
          void create(event);
        }}
      >
        <fieldset>
          <legend>{review ? "Review operator invitation" : "Create User"}</legend>
          {review ? (
            <p>
              {name} · {email}. Branch {listed?.branchName}. Role OPERATOR.
            </p>
          ) : (
            <>
              <label>
                Name
                <input value={name} onChange={(event) => setName(event.target.value)} required />
              </label>
              <label>
                Email
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
              </label>
            </>
          )}
        </fieldset>
        <div className="ui-form-actions">
          {review ? (
            <Button variant="secondary" onClick={() => setReview(false)}>
              Back
            </Button>
          ) : null}
          <Button type="submit" disabled={pending}>
            {review ? "Send invitation" : "Review"}
          </Button>
        </div>
      </form>
    </ListPage>
  );
}
