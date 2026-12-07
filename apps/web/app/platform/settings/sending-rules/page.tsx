"use client";

import { useEffect, useState, type ReactNode } from "react";
import { apiRequest, formatMinor } from "../../../lib/api";
import { useCityCatalog } from "../../../lib/city-catalog";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, FieldCaption, FormTabs, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import { useSaveLock } from "../../../ui/use-save-lock";
import { entryPreview } from "../../../ui/preview-principals";
import { statusTone } from "../../../ui/status";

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

const previewDraft: Rule = {
  id: "preview-draft",
  scopeCountry: "US",
  scopeRegion: null,
  versionNumber: 1,
  status: "DRAFT",
  singleMode: "SET_AMOUNT",
  singleAmountMinor: 100_000,
  monthlyMode: "SET_AMOUNT",
  monthlyAmountMinor: 500_000,
  currencyCode: "USD",
  timezone: "America/New_York",
  effectiveOn: "2026-12-01",
  exactLimitAction: "CONTINUE",
  excessPolicy: "REVIEW_ANY_EXCESS",
  jurisdictionBasis: "SENDER_RESIDENCE",
  bands: [],
  exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW",
  preview: {
    single: { regional: 100_000, effective: 100_000, regionalMode: "SET_AMOUNT" },
    monthly: { regional: 500_000, effective: 500_000, regionalMode: "SET_AMOUNT" },
    thresholdMeaning: "These figures are configuration, not legal limits.",
  },
};

const modes = ["INHERIT", "SET_AMOUNT", "NO_THRESHOLD"] as const;
const modeLabels: Record<(typeof modes)[number], string> = {
  INHERIT: "Inherit",
  SET_AMOUNT: "Set amount",
  NO_THRESHOLD: "No threshold",
};

export default function SendingRulesPage() {
  const session = useSession();
  const saveLock = useSaveLock();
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savedTimezone, setSavedTimezone] = useState("");
  const cities = useCityCatalog(session.token, country).cities;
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

  function load(countryCode = country): void {
    if (!countryCode) {
      setRules([]);
      return;
    }
    if (entryPreview) {
      setRules(countryCode === previewDraft.scopeCountry ? [previewDraft] : []);
      return;
    }
    if (!session.token) {
      return;
    }
    void apiRequest<Rule[]>(`/sending-rules?country=${countryCode}`, session.token).then((result) => {
      if (result.ok) {
        setRules(result.data);
        setError("");
      } else {
        setError(result.error);
      }
    });
  }

  function chooseCountry(next: string): void {
    setEditingId(null);
    setSavedTimezone("");
    setRegion("");
    setCityId("");
    setSingleMode("SET_AMOUNT");
    setSingleAmount("");
    setMonthlyMode("SET_AMOUNT");
    setMonthlyAmount("");
    setEffectiveOn("");
    setExactLimitAction("CONTINUE");
    setExcessPolicy("REVIEW_ANY_EXCESS");
    setBands([{ fromExclusiveMinor: "0", toInclusiveMinor: "", action: "REQUIRE_APPROVAL" }]);
    setTab("scope");
    setError("");
    setNotice("");
    setCountry(next);
    load(next);
  }

  useEffect(() => {
    if (!savedTimezone || cityId) {
      return;
    }
    const match = cities.find((city) => city.timezone === savedTimezone);
    if (match) {
      setCityId(match.id);
    }
  }, [cities, savedTimezone, cityId]);

  function clearDraft(): void {
    setEditingId(null);
    setSavedTimezone("");
    setCountry("");
    setRegion("");
    setCityId("");
    setSingleMode("SET_AMOUNT");
    setSingleAmount("");
    setMonthlyMode("SET_AMOUNT");
    setMonthlyAmount("");
    setEffectiveOn("");
    setExactLimitAction("CONTINUE");
    setExcessPolicy("REVIEW_ANY_EXCESS");
    setBands([{ fromExclusiveMinor: "0", toInclusiveMinor: "", action: "REQUIRE_APPROVAL" }]);
    setTab("scope");
    setRules([]);
  }

  function beginEdit(rule: Rule): void {
    setEditingId(rule.id);
    setCountry(rule.scopeCountry);
    setRegion(rule.scopeRegion ?? "");
    setCityId("");
    setSavedTimezone(rule.timezone);
    setSingleMode(asMode(rule.singleMode));
    setSingleAmount(dollarsField(rule.singleAmountMinor));
    setMonthlyMode(asMode(rule.monthlyMode));
    setMonthlyAmount(dollarsField(rule.monthlyAmountMinor));
    setEffectiveOn(rule.effectiveOn.slice(0, 10));
    setExactLimitAction(rule.exactLimitAction);
    setExcessPolicy(rule.excessPolicy);
    setBands(rule.bands.length > 0
      ? rule.bands.map((band) => ({
        fromExclusiveMinor: dollarsField(band.fromExclusiveMinor),
        toInclusiveMinor: band.toInclusiveMinor === null ? "" : dollarsField(band.toInclusiveMinor),
        action: band.action === "BLOCK_AT_COUNTER" ? "BLOCK_AT_COUNTER" : "REQUIRE_APPROVAL",
      }))
      : [{ fromExclusiveMinor: "0", toInclusiveMinor: "", action: "REQUIRE_APPROVAL" }]);
    setTab("scope");
    setError("");
    setNotice("");
  }

  async function saveRule(): Promise<void> {
    setError("");
    setNotice("");
    const timezone = cities.find((item) => item.id === cityId)?.timezone ?? savedTimezone;
    if (!country || !timezone) {
      setTab("scope");
      setError("Choose the country and a city. The city supplies the compliance timezone.");
      return;
    }
    if (!namedRegion && (singleMode === "INHERIT" || monthlyMode === "INHERIT")) {
      setTab("limits");
      setError("A country-wide rule cannot inherit. Name a state or region, or choose Set amount or No threshold.");
      return;
    }
    const singleAmountMinor = singleMode === "SET_AMOUNT" ? wholeDollars(singleAmount, false) : null;
    const monthlyAmountMinor = monthlyMode === "SET_AMOUNT" ? wholeDollars(monthlyAmount, false) : null;
    if (singleMode === "SET_AMOUNT" && singleAmountMinor === null) {
      setTab("limits");
      setError("Enter the single amount in whole US dollars. 1000 means 1000.00 USD.");
      return;
    }
    if (monthlyMode === "SET_AMOUNT" && monthlyAmountMinor === null) {
      setTab("limits");
      setError("Enter the monthly amount in whole US dollars. 1000 means 1000.00 USD.");
      return;
    }
    const parsedBands = excessPolicy === "BANDS"
      ? bands.map((band) => {
        const fromExclusiveMinor = wholeDollars(band.fromExclusiveMinor, true);
        const toInclusiveMinor = band.toInclusiveMinor.trim() ? wholeDollars(band.toInclusiveMinor, false) : null;
        if (fromExclusiveMinor === null || (band.toInclusiveMinor.trim() && toInclusiveMinor === null)) {
          return null;
        }
        return { fromExclusiveMinor, toInclusiveMinor, action: band.action };
      })
      : [];
    if (parsedBands.some((band) => band === null)) {
      setTab("limits");
      setError("Enter each band in whole US dollars. 1000 means 1000.00 USD.");
      return;
    }
    const nextBands = parsedBands.flatMap((band) => band ? [band] : []);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn)) {
      setTab("scope");
      setError("Choose the effective date.");
      return;
    }
    const body = {
      scopeCountry: country,
      scopeRegion: region.trim() ? region.trim() : null,
      singleMode,
      singleAmountMinor,
      monthlyMode,
      monthlyAmountMinor,
      currencyCode: "USD",
      timezone,
      effectiveOn,
      exactLimitAction,
      excessPolicy,
      bands: nextBands,
    };
    const sameDraft = rules.find((rule) => rule.status === "DRAFT" && sameScope(rule, country, region));
    const targetId = editingId ?? sameDraft?.id ?? null;
    if (entryPreview) {
      const saved = previewRule(targetId ?? "preview-new", body);
      setRules((current) => targetId ? current.map((rule) => rule.id === targetId ? saved : rule) : [saved, ...current]);
      setEditingId(saved.id);
      setSavedTimezone(saved.timezone);
      setNotice("This preview does not save the draft.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest<Rule>(targetId ? `/sending-rules/${targetId}` : "/sending-rules", session.token, {
        method: targetId ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      if (!result.ok) {
        setError(ruleError(result.error));
        if (result.error === "country_requires_explicit_mode" || result.error === "amount_required" || result.error === "bands") {
          setTab("limits");
        }
        return;
      }
      setEditingId(result.data.id);
      setSavedTimezone(result.data.timezone);
      setNotice(`Draft saved. Effective single ${amountText(result.data.preview.single)}. Effective monthly ${amountText(result.data.preview.monthly)}. ${result.data.preview.thresholdMeaning}`);
      load();
    }, "draft");
  }

  async function removeDraft(rule: Rule): Promise<void> {
    setError("");
    setNotice("");
    if (rule.status !== "DRAFT") {
      setError("A published rule stays as it was published.");
      return;
    }
    if (entryPreview) {
      setRules((current) => current.filter((item) => item.id !== rule.id));
      if (editingId === rule.id) {
        clearDraft();
      }
      setNotice("This preview does not delete the draft.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest<{ id: string }>(`/sending-rules/${rule.id}`, session.token, { method: "DELETE" });
      if (!result.ok) {
        setError(result.error === "immutable" ? "A published rule stays as it was published." : "The draft could not be deleted.");
        return;
      }
      if (editingId === rule.id) {
        clearDraft();
      }
      setNotice("Draft deleted. Published rules are unchanged.");
      load();
    }, `delete:${rule.id}`);
  }

  async function publish(id: string): Promise<void> {
    setError("");
    if (entryPreview) {
      setRules((current) => current.map((rule) => rule.id === id ? { ...rule, status: "PUBLISHED" } : rule));
      setNotice("This preview does not publish the draft.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest<Rule>(`/sending-rules/${id}/publication`, session.token, { method: "POST" });
      if (!result.ok) {
        setError("The draft could not be published.");
        return;
      }
      setNotice("Published. This version is immutable.");
      load();
    }, `publish:${id}`);
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Regional sending rules"
          description="These are customer sending limits for a country. Enter whole US dollars: 1000 means 1000.00 USD. They are separate from main-agent credit, branch caps, and operator caps. These figures are configuration, not legal limits."
        />
      }
    >
      <div className="ui-form ui-rules-form">
      <Field className="ui-rules-span" mode="required" label="Country" hint="The sender's country. This page does not ask for a main agent. The rule is stored for the main agent that operates in this country.">
        <select value={country} disabled={editingId !== null} onChange={(event) => chooseCountry(event.target.value)}>
          <option value="">Choose</option>
          {countries.map((item) => (
            <option key={item.code} value={item.code}>{item.name}</option>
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
      {editingId ? <p>Editing this draft. Country and region stay with it. Delete the draft to choose a different place.</p> : null}
      {!editingId && rules.some((rule) => rule.status === "DRAFT") ? (
        <p>This country already has a draft. Saving the same region updates it.</p>
      ) : null}
      <div className="ui-rules-panel" role="tabpanel" id="panel-scope" aria-labelledby="tab-scope" hidden={tab !== "scope"}>
        <p>Jurisdiction: verified sender residence. This is not the registration-form country and not the payout destination.</p>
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
            disabled={editingId !== null}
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
        <Field mode="required" label="Effective date" hint="The first day this rule can apply, after it is published.">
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
          <Field mode="required" label="Single amount, USD" hint="Whole dollars for one transfer. 1000 means 1000.00 USD.">
            <input value={singleAmount} onChange={(event) => setSingleAmount(event.target.value)} inputMode="numeric" />
          </Field>
        ) : null}
        <Field mode="required" label="Calendar-month threshold" hint="How the total sent during one calendar month is limited. The month uses the selected city's timezone.">
          <select value={monthlyMode} onChange={(event) => setMonthlyMode(event.target.value as (typeof modes)[number])}>
            {limitModes.map((mode) => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
          </select>
        </Field>
        {monthlyMode === "SET_AMOUNT" ? (
          <Field mode="required" label="Monthly amount, USD" hint="Whole dollars for the calendar month. 1000 means 1000.00 USD.">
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
            <p>Each band starts above the previous inclusive end. The last band has no upper bound. Amounts are whole US dollars. 1000 means 1000.00 USD.</p>
            {bands.map((band, index) => (
              <div className="ui-rules-band" key={index}>
                <Field mode="required" label="Excess greater than, USD" hint="Whole dollars already past the monthly allowance where this band starts. 1000 means 1000.00 USD.">
                  <input value={band.fromExclusiveMinor} onChange={(event) => setBands(bands.map((item, itemIndex) => itemIndex === index ? { ...item, fromExclusiveMinor: event.target.value } : item))} />
                </Field>
                <Field mode="optional" label="Through, inclusive, USD" hint="The last whole-dollar amount this band covers. Leave it blank when the band has no upper bound. 1000 means 1000.00 USD.">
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
      <div className="ui-rules-actions">
        <Button onClick={() => void saveRule()} pending={saveLock.busy("draft")} disabled={!country || saveLock.pending}>
          {saveLock.busy("draft") ? "Saving..." : editingId || rules.some((rule) => rule.status === "DRAFT" && sameScope(rule, country, region)) ? "Save changes" : "Save draft"}
        </Button>
        {editingId ? <Button variant="secondary" onClick={clearDraft}>Cancel edit</Button> : null}
      </div>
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
                  <div className="ui-rules-actions">
                    <Button variant="secondary" onClick={() => beginEdit(rule)}>Edit</Button>
                    <Button variant="secondary" pending={saveLock.busy(`delete:${rule.id}`)} disabled={saveLock.pending} onClick={() => void removeDraft(rule)}>
                      {saveLock.busy(`delete:${rule.id}`) ? "Saving..." : "Delete"}
                    </Button>
                    <Button pending={saveLock.busy(`publish:${rule.id}`)} disabled={saveLock.pending} onClick={() => void publish(rule.id)}>
                      {saveLock.busy(`publish:${rule.id}`) ? "Publishing..." : "Publish"}
                    </Button>
                  </div>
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

function wholeDollars(value: string, allowZero: boolean): number | null {
  const match = /^(\d+)(?:\.00)?$/.exec(value.trim());
  const whole = match?.[1] ?? "";
  if (!match || (whole.length > 1 && whole.startsWith("0"))) {
    return null;
  }
  const dollars = Number(whole);
  if (!Number.isSafeInteger(dollars) || (dollars === 0 && !allowZero)) {
    return null;
  }
  const minor = dollars * 100;
  return Number.isSafeInteger(minor) ? minor : null;
}

function dollarsField(minor: number | null): string {
  if (minor === null) {
    return "";
  }
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

function asMode(value: string): (typeof modes)[number] {
  return value === "INHERIT" || value === "NO_THRESHOLD" ? value : "SET_AMOUNT";
}

function previewRule(id: string, body: {
  scopeCountry: string;
  scopeRegion: string | null;
  singleMode: string;
  singleAmountMinor: number | null;
  monthlyMode: string;
  monthlyAmountMinor: number | null;
  timezone: string;
  effectiveOn: string;
  exactLimitAction: string;
  excessPolicy: string;
  bands: Rule["bands"];
}): Rule {
  return {
    id,
    scopeCountry: body.scopeCountry,
    scopeRegion: body.scopeRegion,
    versionNumber: 1,
    status: "DRAFT",
    singleMode: body.singleMode,
    singleAmountMinor: body.singleAmountMinor,
    monthlyMode: body.monthlyMode,
    monthlyAmountMinor: body.monthlyAmountMinor,
    currencyCode: "USD",
    timezone: body.timezone,
    effectiveOn: body.effectiveOn,
    exactLimitAction: body.exactLimitAction,
    excessPolicy: body.excessPolicy,
    jurisdictionBasis: "SENDER_RESIDENCE",
    bands: body.bands,
    exceededOutcome: "REQUIRE_COMPLIANCE_REVIEW",
    preview: {
      single: previewSide(body.singleMode, body.singleAmountMinor),
      monthly: previewSide(body.monthlyMode, body.monthlyAmountMinor),
      thresholdMeaning: "These figures are configuration, not legal limits.",
    },
  };
}

function previewSide(mode: string, amount: number | null): Threshold {
  if (mode === "NO_THRESHOLD") {
    return { regional: null, effective: null, regionalMode: "NO_THRESHOLD" };
  }
  if (mode === "SET_AMOUNT") {
    return { regional: amount, effective: amount, regionalMode: "SET_AMOUNT" };
  }
  return { regional: null, effective: null, regionalMode: "MISSING" };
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
    return "Enter the amount in whole US dollars. 1000 means 1000.00 USD.";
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
  if (code === "country_agent") {
    return "No main agent operates in this country.";
  }
  return "The draft could not be saved.";
}

function sameScope(rule: Rule, countryCode: string, regionName: string): boolean {
  return rule.scopeCountry === countryCode && (rule.scopeRegion ?? "") === regionName.trim();
}

function amountText(threshold: Threshold): string {
  if (threshold.regionalMode === "NO_THRESHOLD") {
    return "No threshold";
  }
  if (threshold.regionalMode === "MISSING" || threshold.effective === null) {
    return "Not configured";
  }
  return formatMinor(threshold.effective);
}
