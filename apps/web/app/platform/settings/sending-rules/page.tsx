"use client";

import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { countryOptions } from "../../../lib/countries";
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
  exactLimitAction: string;
  excessPolicy: string;
  jurisdictionBasis: string;
  bands: Array<{ fromExclusiveMinor: number; toInclusiveMinor: number | null; action: string }>;
  exceededOutcome: string;
  preview: { single: Threshold; monthly: Threshold; thresholdMeaning: string };
};

type Band = { fromExclusiveMinor: string; toInclusiveMinor: string; action: "REQUIRE_APPROVAL" | "BLOCK_AT_COUNTER" };

const modes = ["INHERIT", "SET_AMOUNT", "NO_THRESHOLD"] as const;

export default function SendingRulesPage() {
  const session = useSession();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [mainAgentId, setMainAgentId] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [country, setCountry] = useState("");
  const [countryQuery, setCountryQuery] = useState("");
  const [agentCountries, setAgentCountries] = useState<string[]>([]);
  const [exactLimitAction, setExactLimitAction] = useState("CONTINUE");
  const [excessPolicy, setExcessPolicy] = useState("REVIEW_ANY_EXCESS");
  const [bands, setBands] = useState<Band[]>([
    { fromExclusiveMinor: "0", toInclusiveMinor: "", action: "REQUIRE_APPROVAL" },
  ]);
  const countries = useMemo(() => countryOptions(), []);
  const [region, setRegion] = useState("");
  const [singleMode, setSingleMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [singleAmount, setSingleAmount] = useState("");
  const [monthlyMode, setMonthlyMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [monthlyAmount, setMonthlyAmount] = useState("");
  const [timezone, setTimezone] = useState("Africa/Nairobi");
  const [effectiveOn, setEffectiveOn] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function loadCountries(agentId: string): void {
    if (!session.token || !agentId) {
      setAgentCountries([]);
      return;
    }
    void apiRequest<string[]>(`/sending-rules/countries?mainAgentId=${agentId}`, session.token).then((result) => {
      setAgentCountries(result.ok ? result.data : []);
    });
  }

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
        setCountry("");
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
        currencyCode: "USD",
        timezone,
        effectiveOn,
        exactLimitAction,
        excessPolicy,
        bands: excessPolicy === "BANDS"
          ? bands.map((band) => ({
            fromExclusiveMinor: Number(band.fromExclusiveMinor),
            toInclusiveMinor: band.toInclusiveMinor.trim() ? Number(band.toInclusiveMinor) : null,
            action: band.action,
          }))
          : [],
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
      className="ui-settings"
      header={
        <PageHeader
          title="Regional sending rules"
          description="These are customer sending limits. They are separate from main-agent credit, branch caps, and operator caps. A blank amount is not allowed: choose Inherit, Set amount, or No threshold. These figures are configuration, not legal limits."
        />
      }
    >
      <div className="ui-form ui-rules-form">
      <label className="ui-rules-span">
        Main agent
        <select value={mainAgentId} onChange={(event) => { setMainAgentId(event.target.value); setCountry(""); load(event.target.value); loadCountries(event.target.value); }}>
          <option value="">Choose</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.legalName} ({agent.code})</option>
          ))}
        </select>
      </label>
      <h2>Draft a rule</h2>
      <p>Jurisdiction: verified sender residence. This is not the registration-form country and not the payout destination.</p>
      <label>
        Find a country
        <input value={countryQuery} onChange={(event) => setCountryQuery(event.target.value)} />
      </label>
      <label>
        Country of residence
        <select value={country} onChange={(event) => setCountry(event.target.value)}>
          <option value="">Choose</option>
          <optgroup label="Countries with agents">
            {filteredCountries(countries, agentCountries, countryQuery, true).map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </optgroup>
          <optgroup label="Other countries">
            {filteredCountries(countries, agentCountries, countryQuery, false).map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </optgroup>
        </select>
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
        <input value="USD" readOnly />
      </label>
      <p>Sending amounts are in USD for every region. The main agent sets the local rate against USD.</p>
      <label>
        Compliance timezone
        <input value={timezone} onChange={(event) => setTimezone(event.target.value)} />
      </label>
      <label>
        Effective date
        <input value={effectiveOn} onChange={(event) => setEffectiveOn(event.target.value)} placeholder="YYYY-MM-DD" />
      </label>
      <label>
        When the request lands exactly on the monthly allowance
        <select value={exactLimitAction} onChange={(event) => setExactLimitAction(event.target.value)}>
          <option value="CONTINUE">Continue</option>
          <option value="REQUIRE_APPROVAL">Require approval</option>
          <option value="BLOCK_AT_COUNTER">Block at the counter</option>
        </select>
      </label>
      <label>
        When the request is over the monthly allowance
        <select value={excessPolicy} onChange={(event) => setExcessPolicy(event.target.value)}>
          <option value="REVIEW_ANY_EXCESS">Review any excess</option>
          <option value="BLOCK_ANY_EXCESS">Block any excess</option>
          <option value="BANDS">Configure bands</option>
        </select>
      </label>
      {excessPolicy === "BANDS" ? (
        <div>
          <p>Each band starts above the previous inclusive end. The last band has no upper bound. Amounts are minor units.</p>
          {bands.map((band, index) => (
            <div className="ui-rules-band" key={index}>
              <label>
                Excess greater than
                <input value={band.fromExclusiveMinor} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, fromExclusiveMinor: event.target.value } : item))} />
              </label>
              <label>
                Through, inclusive. Leave blank for no upper bound.
                <input value={band.toInclusiveMinor} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, toInclusiveMinor: event.target.value } : item))} />
              </label>
              <label>
                Action
                <select value={band.action} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, action: event.target.value === "BLOCK_AT_COUNTER" ? "BLOCK_AT_COUNTER" : "REQUIRE_APPROVAL" } : item))}>
                  <option value="REQUIRE_APPROVAL">Require approval</option>
                  <option value="BLOCK_AT_COUNTER">Block at the counter</option>
                </select>
              </label>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setBands([...bands, { fromExclusiveMinor: "", toInclusiveMinor: "", action: "BLOCK_AT_COUNTER" }])}>Add band</Button>
        </div>
      ) : null}
      <p>A stricter approved customer limit can require review sooner. It cannot turn a country hard block into a review. A missing policy does not mean unlimited.</p>
      <Button onClick={() => void createRule()} disabled={!mainAgentId}>Save draft</Button>
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <table className="ui-table">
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
              <td>{rule.scopeCountry}{rule.scopeRegion ? ` · ${rule.scopeRegion}` : " · country default"} · verified sender residence · {rule.exactLimitAction} · {rule.excessPolicy}</td>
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

function filteredCountries(
  countries: Array<{ code: string; name: string }>,
  agentCountries: string[],
  query: string,
  withAgents: boolean,
): Array<{ code: string; name: string }> {
  const selected = new Set(agentCountries);
  const needle = query.trim().toLowerCase();
  return countries.filter((country) => {
    const inGroup = withAgents ? selected.has(country.code) : !selected.has(country.code);
    const matches = needle.length === 0 || country.name.toLowerCase().includes(needle) || country.code.toLowerCase().includes(needle);
    return inGroup && matches;
  });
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
