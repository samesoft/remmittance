"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, DataTable, EmptyState, InlineAlert, PageHeader, StatusBadge } from "../../ui/components";
import { AgentTemplateActions } from "../../ui/agent-template-actions";
import { AgentImportPanel, onboardingHref } from "../../ui/agent-import-panel";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { statusTone } from "../../ui/status";

type Address = {
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
};

type Branch = {
  id: string;
  code: string;
  name: string;
  status: string;
  invitationStatus: string;
};

type BranchList = {
  mainAgentName: string;
  mainAgentAddress: Address;
  branches: Branch[];
};

const empty = {
  code: "",
  name: "",
  email: "",
  phone: "",
  timezone: "UTC",
  addressLine1: "",
  addressLine2: "",
  locality: "",
  region: "",
  postalCode: "",
  countryCode: "",
  administratorName: "",
  administratorEmail: "",
};

export default function SubAgentsPage() {
  const session = useSession();
  const [listed, setListed] = useState<BranchList | null>(null);
  const [form, setForm] = useState(empty);
  const [copyAddress, setCopyAddress] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const registrationKey = useRef("");

  async function load(): Promise<void> {
    const result = await apiRequest<BranchList>("/agent/sub-agents", session.token, {
      headers: { "x-membership-id": readMembershipId() },
    });
    if (result.ok) {
      setListed(result.data);
      setError("");
    } else {
      setError(result.error);
    }
  }

  useEffect(() => {
    if (entryPreview) {
      const membership = session.principal?.memberships.find((item) => item.id === readMembershipId());
      setListed({
        mainAgentName: membership?.businessName || "Name unavailable",
        mainAgentAddress: { addressLine1: "", addressLine2: "", locality: "", region: "", postalCode: "", countryCode: "" },
        branches: [],
      });
      return;
    }
    if (session.token && readMembershipId()) {
      void load();
    }
  }, [session.token, session.principal]);

  function update(field: keyof typeof empty, value: string): void {
    if (
      field === "addressLine1" ||
      field === "addressLine2" ||
      field === "locality" ||
      field === "region" ||
      field === "postalCode" ||
      field === "countryCode"
    ) {
      setCopyAddress(false);
    }
    setForm((current) => ({ ...current, [field]: value }));
  }

  function useParentAddress(): void {
    if (!listed) {
      return;
    }
    setCopyAddress(true);
    setForm((current) => ({ ...current, ...listed.mainAgentAddress }));
  }

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (entryPreview) {
      setPending(false);
      setError("This preview does not create branches.");
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<Branch>("/agent/sub-agents", session.token, {
      method: "POST",
      headers: {
        "x-membership-id": readMembershipId(),
        "idempotency-key": registrationKey.current,
      },
      body: JSON.stringify({ ...form, copyMainAgentAddress: copyAddress }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(
      result.data.invitationStatus.includes("FAILED")
        ? "Branch saved. The administrator invitation is still pending delivery."
        : "Branch saved and the administrator invitation was sent.",
    );
    setCreating(false);
    await load();
  }

  return (
    <ListPage
      header={
        <PageHeader
          title="Sub-agents"
          description={listed ? listed.mainAgentName : "Branches for this main agent."}
          action={
            <div className="ui-page-action">
              <Button
                onClick={() => {
                  registrationKey.current = crypto.randomUUID();
                  setForm(empty);
                  setCopyAddress(false);
                  setCreating(true);
                  setNotice("");
                }}
              >
                Create sub-agent
              </Button>
              <AgentTemplateActions kind="sub-agent" />
            </div>
          }
        />
      }
    >
      <AgentImportPanel kind="sub-agent" onImported={() => void load()} />
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {listed && listed.branches.length > 0 ? (
        <DataTable
          caption="Sub-agents"
          columns={[
            { key: "code", header: "Code" },
            { key: "name", header: "Name" },
            { key: "status", header: "Branch status" },
            { key: "invitation", header: "Invitation status" },
          ]}
          rows={listed.branches.map((branch) => ({
            id: branch.id,
            cells: {
              code: <Link href={`/agent/sub-agents/${branch.id}`}>{branch.code}</Link>,
              name: (
                <>
                  {branch.name}
                  {branch.status === "DRAFT" ? (
                    <>
                      {" "}
                      <Link href={onboardingHref("sub-agent", branch.id)}>Complete onboarding</Link>
                    </>
                  ) : null}
                </>
              ),
              status: <StatusBadge tone={statusTone(branch.status)}>{branch.status}</StatusBadge>,
              invitation: <StatusBadge tone={statusTone(branch.invitationStatus)}>{branch.invitationStatus}</StatusBadge>,
            },
          }))}
        />
      ) : null}
      {listed && listed.branches.length === 0 ? (
        <EmptyState title="No branches yet" description="A sub-agent is a branch under this main agent. Its cap does not create a separate balance." />
      ) : null}
      {creating ? (
        <form className="ui-form" onSubmit={create}>
          <fieldset>
            <legend>Branch</legend>
            <label>
              Branch code
              <input value={form.code} onChange={(event) => update("code", event.target.value)} required />
            </label>
            <label>
              Branch name
              <input value={form.name} onChange={(event) => update("name", event.target.value)} required />
            </label>
            <label>
              Business email
              <input type="email" value={form.email} onChange={(event) => update("email", event.target.value)} required />
            </label>
            <label>
              Phone
              <input value={form.phone} onChange={(event) => update("phone", event.target.value)} required />
            </label>
            <label>
              Timezone
              <input value={form.timezone} onChange={(event) => update("timezone", event.target.value)} required />
            </label>
          </fieldset>
          <fieldset>
            <legend>Operating address</legend>
            <Button variant="secondary" onClick={useParentAddress}>
              Copy main-agent address
            </Button>
            <label>
              Address line 1
              <input value={form.addressLine1} onChange={(event) => update("addressLine1", event.target.value)} required={!copyAddress} />
            </label>
            <label>
              Address line 2
              <input value={form.addressLine2} onChange={(event) => update("addressLine2", event.target.value)} />
            </label>
            <label>
              Locality
              <input value={form.locality} onChange={(event) => update("locality", event.target.value)} required={!copyAddress} />
            </label>
            <label>
              Region
              <input value={form.region} onChange={(event) => update("region", event.target.value)} />
            </label>
            <label>
              Postal code
              <input value={form.postalCode} onChange={(event) => update("postalCode", event.target.value)} />
            </label>
            <label>
              Country
              <input value={form.countryCode} onChange={(event) => update("countryCode", event.target.value)} required={!copyAddress} />
            </label>
          </fieldset>
          <fieldset>
            <legend>First branch administrator</legend>
            <label>
              Name
              <input value={form.administratorName} onChange={(event) => update("administratorName", event.target.value)} required />
            </label>
            <label>
              Email
              <input type="email" value={form.administratorEmail} onChange={(event) => update("administratorEmail", event.target.value)} required />
            </label>
          </fieldset>
          {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : "Save branch"}
          </Button>
        </form>
      ) : null}
      {notice && !creating ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
    </ListPage>
  );
}
