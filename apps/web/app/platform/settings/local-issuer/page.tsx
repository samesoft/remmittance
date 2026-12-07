"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";
import { entryPreview } from "../../../ui/preview-principals";
import { statusTone } from "../../../ui/status";

type Outlet = {
  id: string;
  name: string;
  mainAgentId: string;
  mainAgentName: string;
  legalRelationship: string | null;
};

type Version = {
  id: string;
  outletSubAgentId: string | null;
  receiptType: "SEND" | "PAYOUT";
  issuerSubAgentId: string | null;
  versionNumber: number;
  status: string;
  showLegalName: boolean;
  showTradingName: boolean;
  showIssuerAddress: boolean;
  showOutletName: boolean;
  showOutletAddress: boolean;
  registrationCodes: string[];
  notice: string | null;
};

type Preview = {
  outcome: string;
  display?: { lines?: string[] };
};

export default function LocalIssuerPage() {
  const session = useSession();
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [outletId, setOutletId] = useState("");
  const [receiptType, setReceiptType] = useState<"SEND" | "PAYOUT">("SEND");
  const [issuerSubAgentId, setIssuerSubAgentId] = useState("");
  const [showLegalName, setShowLegalName] = useState(true);
  const [showTradingName, setShowTradingName] = useState(false);
  const [showIssuerAddress, setShowIssuerAddress] = useState(false);
  const [showOutletName, setShowOutletName] = useState(true);
  const [showOutletAddress, setShowOutletAddress] = useState(false);
  const [registrationCodes, setRegistrationCodes] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [outletsLoaded, setOutletsLoaded] = useState(false);
  const saveLock = useSaveLock();

  const forAllAgents = outletId === "default";
  const visibleVersions = versions.filter((version) => version.receiptType === receiptType);
  const selected = outlets.find((outlet) => outlet.id === outletId);
  const issuerChoices = outlets.filter((outlet) => outlet.mainAgentId === selected?.mainAgentId);

  function loadOutlets(): void {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    void apiRequest<Outlet[]>("/receipt-issuer-outlets", session.token).then((result) => {
      setOutletsLoaded(true);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOutlets(result.data);
      setError("");
    });
  }

  function loadVersions(nextOutletId: string): void {
    if (!session.token || !admin || !nextOutletId) {
      setVersions([]);
      return;
    }
    const path = nextOutletId === "default" ? "/receipt-issuers?default=true" : `/receipt-issuers?outletId=${nextOutletId}`;
    void apiRequest<Version[]>(path, session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setVersions(result.data);
      setError("");
    });
  }

  useEffect(() => {
    loadOutlets();
  }, [session.token, admin]);

  useEffect(() => {
    loadVersions(outletId);
  }, [session.token, admin, outletId]);

  async function createDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPreview(null);
    await saveLock.run(async () => {
    const codes = registrationCodes
      .split(",")
      .map((code) => code.trim())
      .filter((code) => code.length > 0);
    const result = await apiRequest<Version[]>("/receipt-issuers", session.token, {
      method: "POST",
      body: JSON.stringify({
        outletSubAgentId: forAllAgents ? null : outletId,
        receiptType,
        issuerSubAgentId: forAllAgents ? null : issuerSubAgentId || null,
        showLegalName,
        showTradingName,
        showIssuerAddress,
        showOutletName,
        showOutletAddress,
        registrationCodes: codes,
        notice: notice.trim() || null,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setVersions(result.data);
    setError("");
    }, "draft");
  }

  async function showPreview(versionId: string): Promise<void> {
    const result = await apiRequest<Preview>(`/receipt-issuers/${versionId}/preview`, session.token);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPreview(result.data);
    setError("");
  }

  async function publish(versionId: string): Promise<void> {
    await saveLock.run(async () => {
      const result = await apiRequest<Version[]>(`/receipt-issuers/${versionId}/publication`, session.token, {
        method: "POST",
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setVersions(result.data);
      setError("");
    }, versionId);
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Local issuer & printing"
          description="Choose All agents for one setup that covers every agent. An outlet setup replaces that default for that outlet only. Each receipt still uses that agent's own approved legal name. This screen configures printing. It does not render a receipt."
        />
      }
    >
      {admin && !entryPreview && !outletsLoaded && !error ? <LoadingState label="Loading issuer setups." /> : null}
      <div className="ui-settings-split">
      <form className="ui-form" onSubmit={(event) => void createDraft(event)}>
        <label>
          Applies to
          <select value={outletId} onChange={(event) => {
            setOutletId(event.target.value);
            if (event.target.value === "default") {
              setIssuerSubAgentId("");
            }
          }} required>
            <option value="">Select an outlet</option>
            <option value="default">All agents</option>
            {outlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.mainAgentName} · {outlet.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Receipt type
          <select value={receiptType} onChange={(event) => setReceiptType(event.target.value as "SEND" | "PAYOUT")}>
            <option value="SEND">Send</option>
            <option value="PAYOUT">Payout</option>
          </select>
        </label>
        <label>
          Legal issuer
          <select value={forAllAgents ? "" : issuerSubAgentId} onChange={(event) => setIssuerSubAgentId(event.target.value)} disabled={forAllAgents}>
            <option value="">Main agent legal entity</option>
            {issuerChoices.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name}
                {outlet.legalRelationship ? ` · ${outlet.legalRelationship}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={showLegalName} onChange={(event) => setShowLegalName(event.target.checked)} />
          Legal name
        </label>
        <label>
          <input type="checkbox" checked={showTradingName} onChange={(event) => setShowTradingName(event.target.checked)} />
          Trading name
        </label>
        <label>
          <input
            type="checkbox"
            checked={showIssuerAddress}
            onChange={(event) => setShowIssuerAddress(event.target.checked)}
          />
          Issuer address
        </label>
        <label>
          <input type="checkbox" checked={showOutletName} onChange={(event) => setShowOutletName(event.target.checked)} />
          Serving outlet name
        </label>
        <label>
          <input
            type="checkbox"
            checked={showOutletAddress}
            onChange={(event) => setShowOutletAddress(event.target.checked)}
          />
          Serving outlet address
        </label>
        <label>
          Public registration codes
          <input
            value={registrationCodes}
            onChange={(event) => setRegistrationCodes(event.target.value)}
            placeholder="BUSINESS_REGISTRATION"
          />
        </label>
        <label>
          Notice
          <input value={notice} onChange={(event) => setNotice(event.target.value)} />
        </label>
        <Button type="submit" pending={saveLock.busy("draft")} disabled={saveLock.pending}>
          {saveLock.busy("draft") ? "Saving..." : "Save draft"}
        </Button>
      </form>
      <div className="ui-settings-card">
      {outletId && visibleVersions.length === 0 ? (
        <p>{forAllAgents ? "No default for all agents yet." : "No issuer drafts for this outlet yet. All agents use the default when one is published."}</p>
      ) : null}
      {visibleVersions.map((version) => (
        <p key={version.id}>
          {version.receiptType} v{version.versionNumber} · <StatusBadge tone={statusTone(version.status)}>{version.status}</StatusBadge>
          {" · "}
          <Button variant="secondary" onClick={() => void showPreview(version.id)}>
            Preview
          </Button>
          {version.status === "DRAFT" ? (
            <Button pending={saveLock.busy(version.id)} disabled={saveLock.pending} onClick={() => void publish(version.id)}>
              {saveLock.busy(version.id) ? "Publishing..." : "Publish"}
            </Button>
          ) : null}
        </p>
      ))}
      {preview ? (
        <div>
          <h2>Preview</h2>
          {preview.outcome === "ready" || preview.outcome === "default" ? (
            <pre>{preview.display?.lines?.join("\n")}</pre>
          ) : (
            <p className="error">The designated issuer has no approved legal profile.</p>
          )}
        </div>
      ) : null}
      </div>
      </div>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
    </FormPage>
  );
}
