"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";
import { statusTone } from "../../../ui/status";

type Agent = { id: string; legalName: string; code: string };
type Threshold = { regional: number | null; effective: number | null; regionalMode: string };
type Rule = {
  id: string;
  scopeCountry: string;
  scopeRegion: string | null;
  versionNumber: number;
  status: string;
  singleMode: string;
  singleAmountMinor: number | null;
  monthlyMode: string;
  monthlyAmountMinor: number | null;
  currencyCode: string;
  timezone: string;
  effectiveOn: string;
  exceededOutcome: string;
  preview: { single: Threshold; monthly: Threshold; thresholdMeaning: string };
};

const modes = ["INHERIT", "SET_AMOUNT", "NO_THRESHOLD"] as const;

export default function SendingRulesPage() {
  const session = useSession();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [mainAgentId, setMainAgentId] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [country, setCountry] = useState("US");
  const [region, setRegion] = useState("");
  const [singleMode, setSingleMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [singleAmount, setSingleAmount] = useState("");
  const [monthlyMode, setMonthlyMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [monthlyAmount, setMonthlyAmount] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState("Africa/Nairobi");
  const [effectiveOn, setEffectiveOn] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function load(agentId = mainAgentId): void {
    if (!session.token || !agentId) {
      return;
    }
    void apiRequest<Rule[]>(`/sending-rules?mainAgentId=${agentId}`, session.token).then((result) => {
      if (result.ok) {
        setRules(result.data);
        setError("");
      } else {
        setError(result.error);
      }
    });
  }

  useEffect(() => {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<{ mainAgents: Agent[] }>("/platform/main-agents", session.token).then((result) => {
      if (result.ok) {
        setAgents(result.data.mainAgents);
      }
    });
  }, [session.token]);

  async function createRule(): Promise<void> {
    setError("");
    setNotice("");
    const result = await apiRequest<Rule>("/sending-rules", session.token, {
      method: "POST",
      body: JSON.stringify({
        mainAgentId,
        scopeCountry: country,
        scopeRegion: region.trim() ? region.trim() : null,
        singleMode,
        singleAmountMinor: singleMode === "SET_AMOUNT" ? Number(singleAmount) : null,
        monthlyMode,
        monthlyAmountMinor: monthlyMode === "SET_AMOUNT" ? Number(monthlyAmount) : null,
        currencyCode: currency,
        timezone,
        effectiveOn,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(`Draft saved. Effective single ${amountText(result.data.preview.single)}. Effective monthly ${amountText(result.data.preview.monthly)}. ${result.data.preview.thresholdMeaning}`);
    load();
  }

  async function publish(id: string): Promise<void> {
    setError("");
    const result = await apiRequest<Rule>(`/sending-rules/${id}/publication`, session.token, { method: "POST" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Published. This version is immutable.");
    load();
  }

  return (
    <FormPage
      header={
        <PageHeader
          title="Regional sending rules"
          description="These are customer sending limits. They are separate from main-agent credit, branch caps, and operator caps. A blank amount is not allowed: choose Inherit, Set amount, or No threshold. These figures are configuration, not legal limits."
        />
      }
    >
      <div className="ui-form">
      <label>
        Main agent
        <select value={mainAgentId} onChange={(event) => { setMainAgentId(event.target.value); load(event.target.value); }}>
          <option value="">Choose</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.legalName} ({agent.code})</option>
          ))}
        </select>
      </label>
      <h2>Draft a rule</h2>
      <label>
        Country of residence
        <input value={country} maxLength={2} onChange={(event) => setCountry(event.target.value.toUpperCase())} />
      </label>
      <label>
        State or region
        <input value={region} onChange={(event) => setRegion(event.target.value)} placeholder="Leave empty for the country default" />
      </label>
      <label>
        Single-transfer threshold
        <select value={singleMode} onChange={(event) => setSingleMode(event.target.value as (typeof modes)[number])}>
          {modes.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
        </select>
      </label>
      {singleMode === "SET_AMOUNT" ? (
        <label>
          Single amount in minor units
          <input value={singleAmount} onChange={(event) => setSingleAmount(event.target.value)} inputMode="numeric" />
        </label>
      ) : null}
      <label>
        Calendar-month threshold
        <select value={monthlyMode} onChange={(event) => setMonthlyMode(event.target.value as (typeof modes)[number])}>
          {modes.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
        </select>
      </label>
      {monthlyMode === "SET_AMOUNT" ? (
        <label>
          Monthly amount in minor units
          <input value={monthlyAmount} onChange={(event) => setMonthlyAmount(event.target.value)} inputMode="numeric" />
        </label>
      ) : null}
      <label>
        Currency
        <input value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
      </label>
      <label>
        Compliance timezone
        <input value={timezone} onChange={(event) => setTimezone(event.target.value)} />
      </label>
      <label>
        Effective date
        <input value={effectiveOn} onChange={(event) => setEffectiveOn(event.target.value)} placeholder="YYYY-MM-DD" />
      </label>
      <p>When a threshold is exceeded the outcome is REQUIRE_COMPLIANCE_REVIEW. Spending is measured per sender.</p>
      <Button onClick={() => void createRule()} disabled={!mainAgentId}>Save draft</Button>
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <table>
        <thead>
          <tr>
            <th>Scope</th>
            <th>Version</th>
            <th>Status</th>
            <th>Effective single</th>
            <th>Effective monthly</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rules.map((rule) => (
            <tr key={rule.id}>
              <td>{rule.scopeCountry}{rule.scopeRegion ? ` · ${rule.scopeRegion}` : " · country default"}</td>
              <td>{rule.versionNumber}</td>
              <td><StatusBadge tone={statusTone(rule.status)}>{rule.status}</StatusBadge></td>
              <td>{amountText(rule.preview.single)} ({rule.singleMode})</td>
              <td>{amountText(rule.preview.monthly)} ({rule.monthlyMode})</td>
              <td>
                {rule.status === "DRAFT" ? (
                  <Button onClick={() => void publish(rule.id)}>Publish</Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rules[0] ? <p>{rules[0].preview.thresholdMeaning}</p> : null}
      </div>
    </FormPage>
  );
}

function amountText(threshold: Threshold): string {
  if (threshold.regionalMode === "NO_THRESHOLD") {
    return "No threshold";
  }
  if (threshold.regionalMode === "MISSING" || threshold.effective === null) {
    return "Not configured";
  }
  return String(threshold.effective);
}
