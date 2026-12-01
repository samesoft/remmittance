"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, FormTabs, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { DetailPage } from "../../../ui/patterns";
import { statusTone } from "../../../ui/status";
import { readMembershipId } from "../../../lib/workspace";
import { SpendingLimit } from "./spending-limit";
import { LegalProfilePanel } from "../../../legal/legal-profile-panel";

type Staff = {
  name: string;
  email: string;
  role: string;
  membershipStatus: string;
  invitationStatus: string;
  membershipId: string;
};

type Branch = {
  id: string;
  code: string;
  name: string;
  status: string;
  invitationStatus: string;
  email: string;
  phone: string;
  timezone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  staff: Staff[];
};

export default function SubAgentDetailPage() {
  const params = useParams<{ id: string }>();
  const session = useSession();
  const [branch, setBranch] = useState<Branch | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [tab, setTab] = useState<"Details" | "Legal profile & documents">("Details");

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  async function load(): Promise<void> {
    const result = await apiRequest<Branch>(`/agent/sub-agents/${params.id}`, session.token, {
      headers: headers(),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setBranch(result.data);
    setError("");
  }

  useEffect(() => {
    if (session.token && readMembershipId()) {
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
    const result = await apiRequest<Branch>(path, session.token, { method: "POST", headers: headers() });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await load();
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!branch) {
      return;
    }
    setPending(true);
    const result = await apiRequest<Branch>(`/agent/sub-agents/${branch.id}`, session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        name: branch.name,
        email: branch.email,
        phone: branch.phone,
        timezone: branch.timezone,
        addressLine1: branch.addressLine1,
        addressLine2: branch.addressLine2,
        locality: branch.locality,
        region: branch.region,
        postalCode: branch.postalCode,
        countryCode: branch.countryCode,
      }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setBranch(result.data);
  }

  return (
    <DetailPage
      header={
        <PageHeader
          title={branch?.name ?? "Branch"}
          description={branch ? `Invitation: ${branch.invitationStatus}` : "Loading the branch."}
          breadcrumb={
            <ol>
              <li>
                <Link href="/agent/sub-agents">Sub-agents</Link>
              </li>
              <li aria-current="page">{branch?.name ?? "Branch"}</li>
            </ol>
          }
          action={branch ? <StatusBadge tone={statusTone(branch.status)}>{branch.status}</StatusBadge> : undefined}
        />
      }
    >
      <FormTabs
        label="Branch"
        tabs={[
          { id: "Details", label: "Details" },
          { id: "Legal profile & documents", label: "Legal profile & documents" },
        ]}
        value={tab}
        onChange={(id) => setTab(id as typeof tab)}
      />
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {tab === "Legal profile & documents" ? (
        <LegalProfilePanel token={session.token} path={`/sub-agents/${params.id}/legal-setup`} kind="sub" />
      ) : null}
      {branch && tab === "Details" ? (
        <form className="ui-form" onSubmit={save}>
          <label>
            Branch name
            <input value={branch.name} onChange={(event) => setBranch({ ...branch, name: event.target.value })} required />
          </label>
          <label>
            Business email
            <input value={branch.email} onChange={(event) => setBranch({ ...branch, email: event.target.value })} required />
          </label>
          <label>
            Phone
            <input value={branch.phone} onChange={(event) => setBranch({ ...branch, phone: event.target.value })} required />
          </label>
          <label>
            Timezone
            <input value={branch.timezone} onChange={(event) => setBranch({ ...branch, timezone: event.target.value })} required />
          </label>
          <label>
            Address line 1
            <input value={branch.addressLine1} onChange={(event) => setBranch({ ...branch, addressLine1: event.target.value })} required />
          </label>
          <label>
            Locality
            <input value={branch.locality} onChange={(event) => setBranch({ ...branch, locality: event.target.value })} required />
          </label>
          <label>
            Region
            <input value={branch.region} onChange={(event) => setBranch({ ...branch, region: event.target.value })} />
          </label>
          <label>
            Postal code
            <input value={branch.postalCode} onChange={(event) => setBranch({ ...branch, postalCode: event.target.value })} />
          </label>
          <label>
            Country
            <input value={branch.countryCode} onChange={(event) => setBranch({ ...branch, countryCode: event.target.value })} required />
          </label>
          <div className="ui-form-actions">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : "Save details"}
            </Button>
            {branch.status !== "ACTIVE" ? (
              <Button disabled={pending} onClick={() => void post(`/agent/sub-agents/${branch.id}/activation`)}>
                Activate
              </Button>
            ) : (
              <Button variant="secondary" disabled={pending} onClick={() => void post(`/agent/sub-agents/${branch.id}/suspension`)}>
                Suspend
              </Button>
            )}
            {branch.invitationStatus.startsWith("PENDING") ? (
              <Button variant="secondary" disabled={pending} onClick={() => void post(`/agent/sub-agents/${branch.id}/invitation`)}>
                Resend invitation
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {branch ? <SpendingLimit token={session.token} subAgentId={branch.id} /> : null}
      <h2>Staff</h2>
      <p className="hint">Branch staff are not a list of customer transactions.</p>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Membership</th>
            <th>Invitation</th>
          </tr>
        </thead>
        <tbody>
          {branch?.staff.map((person) => (
            <tr key={`${person.email}-${person.role}-${person.membershipId}`}>
              <td>{person.name}</td>
              <td>{person.email}</td>
              <td>{person.role}</td>
              <td>{person.membershipStatus}</td>
              <td>{person.invitationStatus}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </DetailPage>
  );
}
