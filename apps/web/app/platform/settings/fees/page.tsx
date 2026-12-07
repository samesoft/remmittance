"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor } from "../../../lib/api";
import { useCountryCatalog } from "../../../lib/country-catalog";
import { useSession } from "../../../lib/session";
import { Button, FormTabs, InlineAlert, PageHeader, StatusBadge } from "../../../ui/components";
import { entryPreview } from "../../../ui/preview-principals";
import { FormPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";

type Corridor = { fromCountry: string; toCountry: string };

type Catalog = {
  defaults: Array<{ id: string; versionNumber: number; percent: string; status: string; createdById: string }>;
  corridors: Array<{ id: string; fromCountry: string; toCountry: string; versionNumber: number; percent: string; status: string; createdById: string }>;
  promotions: Array<{
    id: string;
    title: string;
    percent: string;
    allCorridors: boolean;
    corridors: Corridor[];
    timezone: string;
    startsLocal: string;
    endsLocal: string;
    phase: string;
    status: string;
    createdById: string;
  }>;
  grants: Array<{
    id: string;
    mainAgentId: string;
    fromCountry: string;
    toCountry: string;
    currencyCode: string;
    thresholdMinor: string;
    percent: string;
    timezone: string;
    startsLocal: string;
    endsLocal: string;
    phase: string;
    allowDelegation: boolean;
    status: string;
    createdById: string;
  }>;
  agents: Array<{ id: string; code: string; name: string }>;
};

type Quote = {
  status: string;
  reason?: string;
  feeMinor?: string;
  totalMinor?: string;
  currencyCode?: string;
  base?: { source: string; percent: string };
  promotion?: { title: string; percent: string } | null;
  offer?: { percent: string; applied: boolean; reason: string } | null;
  chargedPercent?: string;
  explanation?: string[];
};

const zones = ["UTC", "Africa/Nairobi", "Africa/Lagos", "America/New_York", "Europe/London", "Asia/Dubai"];

function countryName(code: string): string {
  return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
}

function direction(fromCountry: string, toCountry: string): string {
  return `${countryName(fromCountry)} → ${countryName(toCountry)}`;
}

function phaseTone(phase: string): "success" | "warning" | "neutral" | "info" {
  if (phase === "Active") {
    return "success";
  }
  if (phase === "Scheduled") {
    return "info";
  }
  if (phase === "Ended") {
    return "neutral";
  }
  return "warning";
}

export default function FeesPage() {
  const session = useSession();
  const finance =
    session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true ||
    (entryPreview && session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true);
  const countries = useCountryCatalog(session.token);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [defaultPercent, setDefaultPercent] = useState("5");
  const [fromCountry, setFromCountry] = useState("KE");
  const [toCountry, setToCountry] = useState("US");
  const [corridorPercent, setCorridorPercent] = useState("2");
  const [title, setTitle] = useState("Charge 4%");
  const [promotionPercent, setPromotionPercent] = useState("4");
  const [allCorridors, setAllCorridors] = useState(true);
  const [promotionFrom, setPromotionFrom] = useState("US");
  const [promotionTo, setPromotionTo] = useState("KE");
  const [promotionZone, setPromotionZone] = useState("Africa/Nairobi");
  const [promotionStart, setPromotionStart] = useState("2026-07-01T00:00");
  const [promotionEnd, setPromotionEnd] = useState("2026-10-01T00:00");
  const [agentId, setAgentId] = useState("");
  const [grantFrom, setGrantFrom] = useState("US");
  const [grantTo, setGrantTo] = useState("KE");
  const [grantCurrency, setGrantCurrency] = useState("USD");
  const [threshold, setThreshold] = useState("1000");
  const [grantPercent, setGrantPercent] = useState("4");
  const [grantZone, setGrantZone] = useState("UTC");
  const [grantStart, setGrantStart] = useState("2026-01-01T00:00");
  const [grantEnd, setGrantEnd] = useState("2027-01-01T00:00");
  const [allowDelegation, setAllowDelegation] = useState(false);
  const [testFrom, setTestFrom] = useState("US");
  const [testTo, setTestTo] = useState("KE");
  const [testCurrency, setTestCurrency] = useState("USD");
  const [testAmount, setTestAmount] = useState("100");
  const [testAgent, setTestAgent] = useState("");
  const [testAt, setTestAt] = useState("2026-08-15T12:00");
  const [testZone, setTestZone] = useState("UTC");
  const [selector, setSelector] = useState("main-agent");
  const [chosenGrantId, setChosenGrantId] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [platformPercent, setPlatformPercent] = useState("30");
  const [poolPercent, setPoolPercent] = useState("70");
  const [subPercent, setSubPercent] = useState("20");
  const [payingPercent, setPayingPercent] = useState("10");
  const [plans, setPlans] = useState<Array<{ id: string; versionNumber: number; platformPercent: string; poolPercent: string; sendingSubAgentPercent: string; payingAgentPercent: string; status: string; createdById: string }>>([]);
  const [sharePreview, setSharePreview] = useState("");
  const [previewAmount, setPreviewAmount] = useState("48");
  const [tab, setTab] = useState("rates");
  const saveLock = useSaveLock();

  async function load(): Promise<void> {
    if (entryPreview || !session.token || !finance) {
      return;
    }
    const [result, planResult] = await Promise.all([
      apiRequest<Catalog>("/fees", session.token),
      apiRequest<{ plans: typeof plans }>("/commission-plans", session.token),
    ]);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCatalog(result.data);
    if (planResult.ok) {
      setPlans(planResult.data.plans);
    }
    setError("");
    if (!agentId && result.data.agents[0]) {
      setAgentId(result.data.agents[0].id);
    }
    if (!testAgent && result.data.agents[0]) {
      setTestAgent(result.data.agents[0].id);
    }
  }

  useEffect(() => {
    void load();
  }, [session.token, finance]);

  async function submit(path: string, body: unknown, saved: string, key = "save"): Promise<void> {
    await saveLock.run(async () => {
      setNotice("");
      setError("");
      const result = await apiRequest(path, session.token, { method: "POST", body: JSON.stringify(body) });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(saved);
      await load();
    }, key);
  }

  function publish(kind: string, id: string): void {
    void submit(`/fees/${kind}/${id}/publication`, {}, "Published. The previous published version stays in the history.", id);
  }

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Fees & commissions"
          description="Approved rates are added on top of the send principal. A missing rate is not a free transfer."
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/company">Platform</Link>
              </li>
              <li aria-current="page">Fees & commissions</li>
            </ol>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {finance ? null : <p>Fee schedules stay with platform finance.</p>}
      {finance && !entryPreview && catalog === null && !error ? <LoadingState label="Loading fees." /> : null}
      {finance ? (
        <>
          <FormTabs
            label="Fees and commissions"
            tabs={[
              { id: "rates", label: "Rates" },
              { id: "promotions", label: "Promotions" },
              { id: "discounts", label: "Discounts" },
              { id: "test", label: "Test" },
              { id: "commission", label: "Commission" },
            ]}
            value={tab}
            onChange={setTab}
          />
          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === "rates" ? (
          <div className="ui-settings-split">
            <form className="ui-form" onSubmit={(event) => void saveDefault(event)}>
              <h2>Default fee</h2>
              <p className="hint">A saved draft is not the rate customers are charged.</p>
              <label>
                Percent of principal
                <input value={defaultPercent} onChange={(event) => setDefaultPercent(event.target.value)} inputMode="decimal" required />
              </label>
              <Button type="submit" pending={saveLock.busy("default")} disabled={saveLock.pending}>
                {saveLock.busy("default") ? "Saving..." : "Save default draft"}
              </Button>
              <RateTable
                rows={(catalog?.defaults ?? []).map((row) => ({
                  id: row.id,
                  label: `Version ${row.versionNumber} · ${row.percent}%`,
                  status: row.status,
                }))}
                onPublish={(id) => publish("defaults", id)}
                pendingKey={saveLock.pendingKey}
              />
            </form>
            <form className="ui-form" onSubmit={(event) => void saveCorridor(event)}>
              <h2>One direction</h2>
              <p className="hint">Replaces the default for this direction only. The reverse route stays unchanged.</p>
              <label>
                Sending outlet country
                <CountrySelect countries={countries} value={fromCountry} onChange={setFromCountry} />
              </label>
              <label>
                Payout destination
                <CountrySelect countries={countries} value={toCountry} onChange={setToCountry} />
              </label>
              <label>
                Percent of principal
                <input value={corridorPercent} onChange={(event) => setCorridorPercent(event.target.value)} inputMode="decimal" required />
              </label>
              <Button type="submit" pending={saveLock.busy("corridor")} disabled={saveLock.pending}>
                {saveLock.busy("corridor") ? "Saving..." : "Save corridor draft"}
              </Button>
              <RateTable
                rows={(catalog?.corridors ?? []).map((row) => ({
                  id: row.id,
                  label: `${direction(row.fromCountry, row.toCountry)} · ${row.percent}% · v${row.versionNumber}`,
                  status: row.status,
                }))}
                onPublish={(id) => publish("corridors", id)}
                pendingKey={saveLock.pendingKey}
              />
            </form>
          </div>
          ) : null}
          {tab === "promotions" ? (
            <form className="ui-form" onSubmit={(event) => void savePromotion(event)}>
              <h2>Scheduled promotions</h2>
              <p className="hint">The percent is the rate charged. The start is included and the end is excluded.</p>
              <label>
                Name
                <input value={title} onChange={(event) => setTitle(event.target.value)} required />
              </label>
              <label>
                Final rate to charge (%)
                <input value={promotionPercent} onChange={(event) => setPromotionPercent(event.target.value)} inputMode="decimal" required />
              </label>
              <label className="ui-check">
                <input type="checkbox" checked={allCorridors} onChange={(event) => setAllCorridors(event.target.checked)} />
                <span>All directions</span>
              </label>
              {allCorridors ? null : (
                <>
                  <label>
                    From
                    <CountrySelect countries={countries} value={promotionFrom} onChange={setPromotionFrom} />
                  </label>
                  <label>
                    To
                    <CountrySelect countries={countries} value={promotionTo} onChange={setPromotionTo} />
                  </label>
                </>
              )}
              <label>
                Timezone
                <ZoneSelect value={promotionZone} onChange={setPromotionZone} />
              </label>
              <label>
                Starts
                <input type="datetime-local" value={promotionStart} onChange={(event) => setPromotionStart(event.target.value)} required />
              </label>
              <label>
                Ends
                <input type="datetime-local" value={promotionEnd} onChange={(event) => setPromotionEnd(event.target.value)} required />
              </label>
              <Button type="submit" pending={saveLock.busy("promotion")} disabled={saveLock.pending}>
                {saveLock.busy("promotion") ? "Saving..." : "Save promotion draft"}
              </Button>
              <ul className="ui-check-list">
                {(catalog?.promotions ?? []).map((row) => (
                  <li key={row.id}>
                    <span>
                      {row.title} · charge {row.percent}% · {row.allCorridors ? "All directions" : row.corridors.map((item) => direction(item.fromCountry, item.toCountry)).join(", ")}
                      <br />
                      {row.startsLocal} to {row.endsLocal} · {row.timezone}
                    </span>
                    <StatusBadge tone={phaseTone(row.phase)}>{row.phase}</StatusBadge>
                    {row.status === "DRAFT" ? (
                      <Button variant="secondary" pending={saveLock.busy(row.id)} disabled={saveLock.pending} onClick={() => publish("promotions", row.id)}>
                        {saveLock.busy(row.id) ? "Publishing..." : "Publish"}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </form>
          ) : null}
          {tab === "discounts" ? (
            <form className="ui-form" onSubmit={(event) => void saveGrant(event)}>
              <h2>Main-agent discount</h2>
              <p className="hint">This authorizes a lower rate. It applies only after it is published and that main agent chooses it.</p>
              <label>
                Main agent
                <select value={agentId} onChange={(event) => setAgentId(event.target.value)} required>
                  {(catalog?.agents ?? []).map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.code} · {agent.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                From
                <CountrySelect countries={countries} value={grantFrom} onChange={setGrantFrom} />
              </label>
              <label>
                To
                <CountrySelect countries={countries} value={grantTo} onChange={setGrantTo} />
              </label>
              <label>
                Source currency
                <input value={grantCurrency} maxLength={3} onChange={(event) => setGrantCurrency(event.target.value.toUpperCase())} required />
              </label>
              <label>
                Principal greater than
                <input value={threshold} onChange={(event) => setThreshold(event.target.value)} inputMode="decimal" required />
              </label>
              <label>
                Authorized rate (%)
                <input value={grantPercent} onChange={(event) => setGrantPercent(event.target.value)} inputMode="decimal" required />
              </label>
              <label>
                Timezone
                <ZoneSelect value={grantZone} onChange={setGrantZone} />
              </label>
              <label>
                Starts
                <input type="datetime-local" value={grantStart} onChange={(event) => setGrantStart(event.target.value)} required />
              </label>
              <label>
                Ends
                <input type="datetime-local" value={grantEnd} onChange={(event) => setGrantEnd(event.target.value)} required />
              </label>
              <label className="ui-check">
                <input type="checkbox" checked={allowDelegation} onChange={(event) => setAllowDelegation(event.target.checked)} />
                <span>Operators may select this rate</span>
              </label>
              <Button type="submit" pending={saveLock.busy("grant")} disabled={saveLock.pending}>
                {saveLock.busy("grant") ? "Saving..." : "Save grant draft"}
              </Button>
              <ul className="ui-check-list">
                {(catalog?.grants ?? []).map((row) => (
                  <li key={row.id}>
                    <span>
                      {catalog?.agents.find((agent) => agent.id === row.mainAgentId)?.name ?? "Main agent"} · {direction(row.fromCountry, row.toCountry)} · {row.percent}% when {row.currencyCode} principal is greater than {formatMinor(Number(row.thresholdMinor), row.currencyCode)}
                      {row.allowDelegation ? " · operators may select it" : ""}
                    </span>
                    <StatusBadge tone={phaseTone(row.phase)}>{row.phase}</StatusBadge>
                    {row.status === "DRAFT" ? (
                      <Button variant="secondary" pending={saveLock.busy(row.id)} disabled={saveLock.pending} onClick={() => publish("grants", row.id)}>
                        {saveLock.busy(row.id) ? "Publishing..." : "Publish"}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </form>
          ) : null}
          {tab === "test" ? (
          <form className="ui-form" onSubmit={(event) => void testFee(event)}>
            <h2>Test a fee</h2>
            <label>
              From
              <CountrySelect countries={countries} value={testFrom} onChange={setTestFrom} />
            </label>
            <label>
              To
              <CountrySelect countries={countries} value={testTo} onChange={setTestTo} />
            </label>
            <label>
              Source currency
              <input value={testCurrency} maxLength={3} onChange={(event) => setTestCurrency(event.target.value.toUpperCase())} required />
            </label>
            <label>
              Principal
              <input value={testAmount} onChange={(event) => setTestAmount(event.target.value)} inputMode="decimal" required />
            </label>
            <label>
              Main agent
              <select value={testAgent} onChange={(event) => setTestAgent(event.target.value)} required>
                {(catalog?.agents ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.code} · {agent.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date and time
              <input type="datetime-local" value={testAt} onChange={(event) => setTestAt(event.target.value)} required />
            </label>
            <label>
              Timezone
              <ZoneSelect value={testZone} onChange={setTestZone} />
            </label>
            <label>
              Who chooses a discount
              <select value={selector} onChange={(event) => setSelector(event.target.value)}>
                <option value="preview">Preview only</option>
                <option value="main-agent">The main agent</option>
                <option value="operator">An operator</option>
              </select>
            </label>
            <label>
              Optional agent offer
              <select value={chosenGrantId} onChange={(event) => setChosenGrantId(event.target.value)}>
                <option value="">None</option>
                {(catalog?.grants ?? []).filter((row) => row.status === "PUBLISHED").map((row) => (
                  <option key={row.id} value={row.id}>
                    {direction(row.fromCountry, row.toCountry)} · {row.percent}%
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" pending={saveLock.busy("test")} disabled={saveLock.pending}>
              {saveLock.busy("test") ? "Loading..." : "Test this fee"}
            </Button>
            {quote ? <QuoteResult quote={quote} /> : null}
          </form>
          ) : null}
          {tab === "commission" ? (
          <div className="ui-settings-split">
          <form className="ui-form" onSubmit={(event) => void savePlan(event)}>
            <h2>Commission plan</h2>
            <p className="hint">Platform and the pool are shares of the fee. The sub-agent and paying agent are shares of that pool.</p>
            <label>
              Platform percent of the fee
              <input value={platformPercent} onChange={(event) => setPlatformPercent(event.target.value)} inputMode="decimal" required />
            </label>
            <label>
              Sending pool percent of the fee
              <input value={poolPercent} onChange={(event) => setPoolPercent(event.target.value)} inputMode="decimal" required />
            </label>
            <label>
              Sending sub-agent percent of the pool
              <input value={subPercent} onChange={(event) => setSubPercent(event.target.value)} inputMode="decimal" required />
            </label>
            <label>
              Paying agent percent of the pool
              <input value={payingPercent} onChange={(event) => setPayingPercent(event.target.value)} inputMode="decimal" required />
            </label>
            <Button type="submit" pending={saveLock.busy("commission")} disabled={saveLock.pending}>
              {saveLock.busy("commission") ? "Saving..." : "Save commission draft"}
            </Button>
            <ul className="ui-check-list">
              {plans.map((plan) => (
                <li key={plan.id}>
                  <span>
                    Version {plan.versionNumber} · platform {plan.platformPercent}% · pool {plan.poolPercent}% · sub-agent {plan.sendingSubAgentPercent}% of the pool · paying agent {plan.payingAgentPercent}% of the pool
                  </span>
                  <StatusBadge tone={plan.status === "PUBLISHED" ? "success" : "warning"}>{plan.status}</StatusBadge>
                  {plan.status === "DRAFT" ? (
                    <Button variant="secondary" pending={saveLock.busy(plan.id)} disabled={saveLock.pending} onClick={() => void submit(`/commission-plans/${plan.id}/publication`, {}, "Commission plan published.", plan.id)}>
                      {saveLock.busy(plan.id) ? "Publishing..." : "Publish"}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </form>
          <form
            className="ui-form"
            onSubmit={(event) => {
              event.preventDefault();
              const feeMinor = dollarsToMinor(previewAmount);
              if (feeMinor === undefined) {
                setSharePreview("Enter the actual fee in dollars and cents.");
                return;
              }
              void saveLock.run(async () => {
                const result = await apiRequest<{ platformMinor: string; sendingMainAgentMinor: string; sendingSubAgentMinor: string; payingAgentMinor: string }>(
                  "/commission-plans/preview",
                  session.token,
                  { method: "POST", body: JSON.stringify({ feeMinor: Number(feeMinor) }) },
                );
                if (!result.ok) {
                  setSharePreview(result.error === "no_commission_plan" ? "No commission plan is published." : result.error);
                  return;
                }
                setSharePreview(
                  `Platform ${formatMinor(Number(result.data.platformMinor), "USD")} · sending main agent ${formatMinor(Number(result.data.sendingMainAgentMinor), "USD")} · sending sub-agent ${formatMinor(Number(result.data.sendingSubAgentMinor), "USD")} · paying agent ${formatMinor(Number(result.data.payingAgentMinor), "USD")}`,
                );
              }, "shares");
            }}
          >
            <h2>Allocation preview</h2>
            <p className="hint">Customer receipts show the fee and total, not these shares.</p>
            <label>
              Actual fee in USD
              <input value={previewAmount} onChange={(event) => setPreviewAmount(event.target.value)} inputMode="decimal" required />
            </label>
            <Button type="submit" pending={saveLock.busy("shares")} disabled={saveLock.pending}>
              {saveLock.busy("shares") ? "Loading..." : "Preview shares"}
            </Button>
            {sharePreview ? <p className="hint">{sharePreview}</p> : null}
          </form>
          </div>
          ) : null}
          </div>
        </>
      ) : null}
    </FormPage>
  );

  async function saveDefault(event: FormEvent): Promise<void> {
    event.preventDefault();
    await submit("/fees/defaults", { percent: defaultPercent }, "Default draft saved. Publish it to charge customers.", "default");
  }

  function listed(code: string): boolean {
    return countries.some((country) => country.code === code);
  }

  async function saveCorridor(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!listed(fromCountry) || !listed(toCountry)) {
      setError("Choose both countries from the country table.");
      return;
    }
    await submit("/fees/corridors", { fromCountry, toCountry, percent: corridorPercent }, "Corridor draft saved for this direction only.", "corridor");
  }

  async function savePromotion(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!allCorridors && (!listed(promotionFrom) || !listed(promotionTo))) {
      setError("Choose both countries from the country table.");
      return;
    }
    await submit("/fees/promotions", {
      title,
      percent: promotionPercent,
      allCorridors,
      corridors: allCorridors ? [] : [{ fromCountry: promotionFrom, toCountry: promotionTo }],
      timezone: promotionZone,
      startsLocal: promotionStart,
      endsLocal: promotionEnd,
    }, "Promotion draft saved. It applies only after it is published, and only while it is active.", "promotion");
  }

  async function savePlan(event: FormEvent): Promise<void> {
    event.preventDefault();
    await submit(
      "/commission-plans",
      {
        platformPercent,
        poolPercent,
        sendingSubAgentPercent: subPercent,
        payingAgentPercent: payingPercent,
      },
      "Commission draft saved. Publish it before the shares are used. The example percentages are not a published plan.",
      "commission",
    );
  }

  async function saveGrant(event: FormEvent): Promise<void> {
    event.preventDefault();
    const thresholdMinor = dollarsToMinor(threshold);
    if (thresholdMinor === undefined) {
      setError("Enter the threshold in dollars and cents. Greater than uses the principal before fees.");
      return;
    }
    if (!listed(grantFrom) || !listed(grantTo)) {
      setError("Choose both countries from the country table.");
      return;
    }
    await submit("/fees/grants", {
      mainAgentId: agentId,
      fromCountry: grantFrom,
      toCountry: grantTo,
      currencyCode: grantCurrency,
      thresholdMinor,
      percent: grantPercent,
      timezone: grantZone,
      startsLocal: grantStart,
      endsLocal: grantEnd,
      allowDelegation,
    }, "Discount permission saved as a draft. It does not change a transfer until it is published and chosen.", "grant");
  }

  async function testFee(event: FormEvent): Promise<void> {
    event.preventDefault();
    const principalMinor = dollarsToMinor(testAmount);
    if (principalMinor === undefined || principalMinor <= 0) {
      setError("Enter the principal in major units with up to two decimal places.");
      return;
    }
    if (!listed(testFrom) || !listed(testTo)) {
      setError("Choose both countries from the country table.");
      return;
    }
    setQuote(null);
    await saveLock.run(async () => {
    const result = await apiRequest<Quote>("/fees/preview", session.token, {
      method: "POST",
      body: JSON.stringify({
        fromCountry: testFrom,
        toCountry: testTo,
        currencyCode: testCurrency,
        principalMinor,
        mainAgentId: testAgent,
        atLocal: testAt,
        timezone: testZone,
        selector,
        chosenGrantId: chosenGrantId || null,
      }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError("");
    setQuote(result.data);
    }, "test");
  }
}

function CountrySelect({
  countries,
  value,
  onChange,
}: {
  countries: Array<{ code: string; name: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  const selected = countries.some((country) => country.code === value) ? value : "";
  return (
    <select value={selected} onChange={(event) => onChange(event.target.value)}>
      <option value="">Choose</option>
      {countries.map((country) => (
        <option key={country.code} value={country.code}>
          {country.name}
        </option>
      ))}
    </select>
  );
}

function ZoneSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {zones.map((zone) => (
        <option key={zone} value={zone}>
          {zone}
        </option>
      ))}
    </select>
  );
}

function RateTable({
  rows,
  onPublish,
  pendingKey,
}: {
  rows: Array<{ id: string; label: string; status: string }>;
  onPublish: (id: string) => void;
  pendingKey: string;
}) {
  if (rows.length === 0) {
    return <p className="hint">No versions yet.</p>;
  }
  return (
    <ul className="ui-check-list">
      {rows.map((row) => (
        <li key={row.id}>
          <span>{row.label}</span>
          <StatusBadge tone={row.status === "PUBLISHED" ? "success" : "warning"}>{row.status}</StatusBadge>
          {row.status === "DRAFT" ? (
            <Button variant="secondary" pending={pendingKey === row.id} disabled={pendingKey.length > 0} onClick={() => onPublish(row.id)}>
              {pendingKey === row.id ? "Publishing..." : "Publish"}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function QuoteResult({ quote }: { quote: Quote }) {
  if (quote.status !== "priced") {
    return (
      <div>
        <p>{quote.reason === "no_approved_fee" ? "No approved rate covers this direction." : "This fee cannot be used."}</p>
        {(quote.explanation ?? []).map((line) => (
          <p key={line} className="hint">{line}</p>
        ))}
      </div>
    );
  }
  return (
    <div>
      <p>
        Source: {quote.base?.source} {quote.base?.percent}%
        {quote.promotion ? ` · promotion “${quote.promotion.title}” charges ${quote.promotion.percent}%` : ""}
        {quote.offer ? ` · offer ${quote.offer.percent}% ${quote.offer.applied ? "applied" : "not applied"}` : ""}
      </p>
      <p>
        Final rate {quote.chargedPercent}% · fee {formatMinor(Number(quote.feeMinor), quote.currencyCode)} · collect {formatMinor(Number(quote.totalMinor), quote.currencyCode)}
      </p>
      {(quote.explanation ?? []).map((line) => (
        <p key={line} className="hint">{line}</p>
      ))}
    </div>
  );
}
