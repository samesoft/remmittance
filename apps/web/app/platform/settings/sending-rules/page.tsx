"use client";

import { useEffect, useState, type ReactNode } from "react";
import { apiRequest } from "../../../lib/api";
import { useCityCatalog } from "../../../lib/city-catalog";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, FieldCaption, FormTabs, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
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
const modeLabels: Record<(typeof modes)[number], string> = {
  INHERIT: "Inherit",
  SET_AMOUNT: "Set amount",
  NO_THRESHOLD: "No threshold",
};

export default function SendingRulesPage() {
  const session = useSession();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [mainAgentId, setMainAgentId] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [country, setCountry] = useState("");
  const [exactLimitAction, setExactLimitAction] = useState("CONTINUE");
  const [excessPolicy, setExcessPolicy] = useState("REVIEW_ANY_EXCESS");
  const [bands, setBands] = useState<Band[]>([
    { fromExclusiveMinor: "0", toInclusiveMinor: "", action: "REQUIRE_APPROVAL" },
  ]);
  const countries = useCountryCatalog(session.token);
  const [region, setRegion] = useState("");
  const [cityId, setCityId] = useState("");
  const cities = useCityCatalog(session.token, country);
  const [singleMode, setSingleMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [singleAmount, setSingleAmount] = useState("");
  const [monthlyMode, setMonthlyMode] = useState<(typeof modes)[number]>("SET_AMOUNT");
  const [monthlyAmount, setMonthlyAmount] = useState("");
  const [effectiveOn, setEffectiveOn] = useState("");
  const [tab, setTab] = useState("scope");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const namedRegion = region.trim().length > 0;
  const limitModes = namedRegion ? modes : modes.filter((mode) => mode !== "INHERIT");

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
    const city = cities.find((item) => item.id === cityId);
    if (!country || !city) {
      setTab("scope");
      setError("Choose the country and a city. The city supplies the compliance timezone.");
      return;
    }
    if (!namedRegion && (singleMode === "INHERIT" || monthlyMode === "INHERIT")) {
      setTab("limits");
      setError("A country-wide rule cannot inherit. Name a state or region, or choose Set amount or No threshold.");
      return;
    }
    const singleAmountMinor = singleMode === "SET_AMOUNT" ? cents(singleAmount) : null;
    const monthlyAmountMinor = monthlyMode === "SET_AMOUNT" ? cents(monthlyAmount) : null;
    if (singleMode === "SET_AMOUNT" && singleAmountMinor === null) {
      setTab("limits");
      setError("Enter the single amount in US cents. 10000 means 100.00 USD.");
      return;
    }
    if (monthlyMode === "SET_AMOUNT" && monthlyAmountMinor === null) {
      setTab("limits");
      setError("Enter the monthly amount in US cents. 10000 means 100.00 USD.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn)) {
      setTab("scope");
      setError("Choose the effective date.");
      return;
    }
    const result = await apiRequest<Rule>("/sending-rules", session.token, {
      method: "POST",
      body: JSON.stringify({
        mainAgentId,
        scopeCountry: country,
        scopeRegion: region.trim() ? region.trim() : null,
        singleMode,
        singleAmountMinor,
        monthlyMode,
        monthlyAmountMinor,
        currencyCode: "USD",
        timezone: city.timezone,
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
      setError(ruleError(result.error));
      if (result.error === "country_requires_explicit_mode" || result.error === "amount_required" || result.error === "bands") {
        setTab("limits");
      }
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
      <Field className="ui-rules-span" mode="required" label="Main agent" hint="The business these limits belong to. Publishing the first rule stores USD as its sending currency.">
        <select value={mainAgentId} onChange={(event) => { setMainAgentId(event.target.value); setCountry(""); setCityId(""); load(event.target.value); }}>
          <option value="">Choose</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.legalName} ({agent.code})</option>
          ))}
        </select>
      </Field>
      <div className="ui-rules-span">
        <FormTabs
          label="Draft a rule"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "scope", label: "Scope" },
            { id: "limits", label: "Limits" },
          ]}
        />
      </div>
      <div className="ui-rules-panel" role="tabpanel" id="panel-scope" aria-labelledby="tab-scope" hidden={tab !== "scope"}>
        <p>Jurisdiction: verified sender residence. This is not the registration-form country and not the payout destination.</p>
        <Field mode="required" label="Country of residence" hint="The sender's verified home country. This is not where the money is paid out.">
          <select value={country} onChange={(event) => { setCountry(event.target.value); setCityId(""); }}>
            <option value="">Choose</option>
            {countries.map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </select>
        </Field>
        <Field mode="required" label="City" hint="A city saved for this country. Choosing it fills the compliance timezone.">
          <select value={cityId} onChange={(event) => setCityId(event.target.value)}>
            <option value="">{country ? "Choose" : "Choose a country first"}</option>
            {cities.map((city) => (
              <option key={city.id} value={city.id}>{city.name}</option>
            ))}
          </select>
        </Field>
        <Field mode="optional" label="State or region" hint="Leave this empty to cover the whole country. A named region can inherit the country amounts or set its own.">
          <input
            value={region}
            placeholder="Leave empty for the country default"
            onChange={(event) => {
              const next = event.target.value;
              setRegion(next);
              if (!next.trim()) {
                if (singleMode === "INHERIT") {
                  setSingleMode("SET_AMOUNT");
                }
                if (monthlyMode === "INHERIT") {
                  setMonthlyMode("SET_AMOUNT");
                }
              }
            }}
          />
        </Field>
        <Field mode="required" label="Currency" hint="Sending amounts are USD for every region. The main agent sets its local rate against USD separately.">
          <input value="USD" readOnly />
        </Field>
        <Field mode="required" label="Compliance timezone" hint="Filled from the selected city. The calendar month starts and ends in this timezone.">
          <input value={cities.find((city) => city.id === cityId)?.timezone ?? ""} readOnly placeholder="Choose a city" />
        </Field>
        <Field mode="required" label="Effective date" hint="The first day this rule can apply, after a different platform administrator publishes it.">
          <input type="date" value={effectiveOn} onChange={(event) => setEffectiveOn(event.target.value)} />
        </Field>
      </div>
      <div className="ui-rules-panel" role="tabpanel" id="panel-limits" aria-labelledby="tab-limits" hidden={tab !== "limits"}>
        <p>Inherit is available only after a state or region is named. A country-wide rule uses Set amount or No threshold.</p>
        <Field mode="required" label="Single-transfer threshold" hint="How one transfer is limited. Set amount needs a figure. No threshold sets no single-transfer cap. Inherit uses the country rule and applies only when a region is named.">
          <select value={singleMode} onChange={(event) => setSingleMode(event.target.value as (typeof modes)[number])}>
            {limitModes.map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
          </select>
        </Field>
        {singleMode === "SET_AMOUNT" ? (
          <Field mode="required" label="Single amount in minor units" hint="The cap for one transfer, in US cents. 10000 means 100.00 USD.">
            <input value={singleAmount} onChange={(event) => setSingleAmount(event.target.value)} inputMode="numeric" />
          </Field>
        ) : null}
        <Field mode="required" label="Calendar-month threshold" hint="How the total sent during one calendar month is limited. The month uses the selected city's timezone.">
          <select value={monthlyMode} onChange={(event) => setMonthlyMode(event.target.value as (typeof modes)[number])}>
            {limitModes.map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
          </select>
        </Field>
        {monthlyMode === "SET_AMOUNT" ? (
          <Field mode="required" label="Monthly amount in minor units" hint="The cap for the calendar month, in US cents. 10000 means 100.00 USD.">
            <input value={monthlyAmount} onChange={(event) => setMonthlyAmount(event.target.value)} inputMode="numeric" />
          </Field>
        ) : null}
        <Field mode="required" label="When the request lands exactly on the monthly allowance" hint="What the counter does when a transfer lands exactly on the monthly allowance.">
          <select value={exactLimitAction} onChange={(event) => setExactLimitAction(event.target.value)}>
            <option value="CONTINUE">Continue</option>
            <option value="REQUIRE_APPROVAL">Require approval</option>
            <option value="BLOCK_AT_COUNTER">Block at the counter</option>
          </select>
        </Field>
        <Field mode="required" label="When the request is over the monthly allowance" hint="What the counter does when a transfer goes past the monthly allowance.">
          <select value={excessPolicy} onChange={(event) => setExcessPolicy(event.target.value)}>
            <option value="REVIEW_ANY_EXCESS">Review any excess</option>
            <option value="BLOCK_ANY_EXCESS">Block any excess</option>
            <option value="BANDS">Configure bands</option>
          </select>
        </Field>
        {excessPolicy === "BANDS" ? (
          <div>
            <p>Each band starts above the previous inclusive end. The last band has no upper bound. Amounts are minor units.</p>
            {bands.map((band, index) => (
              <div className="ui-rules-band" key={index}>
                <Field mode="required" label="Excess greater than" hint="The amount already past the monthly allowance where this band starts, in US cents.">
                  <input value={band.fromExclusiveMinor} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, fromExclusiveMinor: event.target.value } : item))} />
                </Field>
                <Field mode="optional" label="Through, inclusive" hint="The last amount this band covers, in US cents. Leave it blank when the band has no upper bound.">
                  <input value={band.toInclusiveMinor} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, toInclusiveMinor: event.target.value } : item))} />
                </Field>
                <Field mode="required" label="Action" hint="Review asks for approval. Block stops the transfer at the counter.">
                  <select value={band.action} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, action: event.target.value === "BLOCK_AT_COUNTER" ? "BLOCK_AT_COUNTER" : "REQUIRE_APPROVAL" } : item))}>
                    <option value="REQUIRE_APPROVAL">Require approval</option>
                    <option value="BLOCK_AT_COUNTER">Block at the counter</option>
                  </select>
                </Field>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setBands([...bands, { fromExclusiveMinor: "", toInclusiveMinor: "", action: "BLOCK_AT_COUNTER" }])}>Add band</Button>
          </div>
        ) : null}
      </div>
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

function cents(value: string): number | null {
  const text = value.trim();
  if (!/^[1-9]\d*$/.test(text)) {
    return null;
  }
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : null;
}

function Field({
  hint,
  className,
  mode,
  label,
  children,
}: {
  hint: string;
  className?: string;
  mode: "required" | "optional";
  label: string;
  children: ReactNode;
}) {
  return (
    <label className={className} title={hint}>
      <FieldCaption mode={mode}>{label}</FieldCaption>
      {children}
      <span className="ui-field-tip">{hint}</span>
    </label>
  );
}

function ruleError(code: string): string {
  if (code === "country_requires_explicit_mode") {
    return "A country-wide rule cannot inherit. Name a state or region, or choose Set amount or No threshold.";
  }
  if (code === "amount_required") {
    return "Enter the amount in US cents, or choose No threshold.";
  }
  if (code === "usd_only" || code === "currency_unavailable") {
    return "Sending amounts use USD.";
  }
  if (code === "bands") {
    return "The excess bands must cover every amount above the allowance, and the last band has no upper bound.";
  }
  if (code === "invalid") {
    return "Check the country, city, and effective date.";
  }
  return "The draft could not be saved.";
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
