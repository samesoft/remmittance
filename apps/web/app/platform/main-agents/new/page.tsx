"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { apiRequest } from "../../../lib/api";
import { countryOptions } from "../../../lib/countries";
import { useSession } from "../../../lib/session";
import { Button, FormField, FormTabs, InlineAlert, PageHeader, Select } from "../../../ui/components";
import { FormPage } from "../../../ui/patterns";
import {
  createFields,
  emptyDraft,
  laterDocuments,
  publishedRegions,
  registrationRequired,
  requirementGate,
  validateCreateAgent,
  type ChecklistPreview,
  type Draft,
  type RequirementVersion,
  type TabId,
} from "../create-agent";

const tabs: Array<{ id: TabId; label: string }> = [
  { id: "business", label: "Business & registration" },
  { id: "address", label: "Address & contact" },
  { id: "administrator", label: "Administrator" },
  { id: "review", label: "Review & create" },
];

type CreatedAgent = { id: string; deliveryStatus?: string };

const preview = process.env.NEXT_PUBLIC_ENTRY_PREVIEW === "demo";

export default function CreateMainAgentPage() {
  const session = useSession();
  const registrationKey = useRef("");
  const countries = useMemo(() => countryOptions(), []);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tab, setTab] = useState<TabId>("business");
  const [versions, setVersions] = useState<RequirementVersion[]>([]);
  const [checklist, setChecklist] = useState<ChecklistPreview | null>(null);
  const [issues, setIssues] = useState<ReturnType<typeof validateCreateAgent>>([]);
  const [focusKey, setFocusKey] = useState<keyof Draft | "">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [created, setCreated] = useState<CreatedAgent | null>(null);
  const [pending, setPending] = useState(false);
  const initial = useMemo(() => emptyDraft(), []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  useEffect(() => {
    registrationKey.current = crypto.randomUUID();
  }, []);

  const regions = publishedRegions(versions, draft.countryCode);
  const gate = requirementGate(draft.countryCode, regions, draft.region);
  const numberRequired = registrationRequired(checklist, gate);
  const fields = createFields({ regionRequired: regions.length > 0, registrationRequired: numberRequired });
  const documents = laterDocuments(checklist);

  useEffect(() => {
    if (!dirty || created) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, created]);

  useEffect(() => {
    if (preview || !session.token) {
      return;
    }
    void apiRequest<RequirementVersion[]>("/agent-requirements", session.token).then((result) => {
      if (result.ok) {
        setVersions(result.data);
      }
    });
  }, [session.token]);

  useEffect(() => {
    setChecklist(null);
    if (preview || !session.token || gate !== "ready_to_query") {
      return;
    }
    const params = new URLSearchParams({
      country: draft.countryCode,
      basis: "BUSINESS_REGISTRATION",
      entity: "MAIN_AGENT",
    });
    if (regions.length > 0) {
      params.set("region", draft.region.trim());
    }
    let cancelled = false;
    void apiRequest<ChecklistPreview>(`/agent-requirements/effective?${params.toString()}`, session.token).then((result) => {
      if (!cancelled && result.ok) {
        setChecklist(result.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session.token, gate, draft.countryCode, draft.region, regions.length]);

  useEffect(() => {
    if (!focusKey) {
      return;
    }
    document.getElementById(`field-${focusKey}`)?.focus();
    setFocusKey("");
  }, [tab, focusKey]);

  function update(field: keyof Draft, value: string): void {
    setDraft((current) => ({ ...current, [field]: field === "countryCode" ? value.toUpperCase() : value }));
  }

  function openField(key: keyof Draft): void {
    const field = fields.find((item) => item.key === key);
    setTab(field?.tab ?? "business");
    setFocusKey(key);
  }

  function leave(event: MouseEvent<HTMLAnchorElement>): void {
    if (!dirty || created) {
      return;
    }
    if (!window.confirm("Leave this form? The entries you typed will be discarded.")) {
      event.preventDefault();
    }
  }

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement) || submitter.name !== "create") {
      return;
    }
    const found = validateCreateAgent(draft, { regionRequired: regions.length > 0, registrationRequired: numberRequired });
    setIssues(found);
    setError("");
    if (found.length > 0) {
      const first = found[0];
      if (first) {
        openField(first.key);
      }
      return;
    }
    if (preview) {
      setError("This preview does not create agents.");
      return;
    }
    setPending(true);
    const result = await apiRequest<CreatedAgent>("/platform/main-agents", session.token, {
      method: "POST",
      headers: { "idempotency-key": registrationKey.current },
      body: JSON.stringify(draft),
    });
    setPending(false);
    if (!result.ok) {
      setError(
        result.status === 409
          ? "The server rejected this agent. The agent code may already exist. The entries on this form are still here."
          : result.error,
      );
      return;
    }
    setCreated(result.data);
    setNotice(
      result.data.deliveryStatus === "SENT"
        ? "Main agent saved and the invitation was sent."
        : "Main agent saved. The invitation is still pending delivery.",
    );
  }

  function shown(key: keyof Draft): string {
    const value = draft[key].trim();
    if (value.length === 0) {
      return "Not provided";
    }
    if (key === "countryCode") {
      return countries.find((country) => country.code === value)?.name ?? value;
    }
    return value;
  }

  const invalid = new Set(issues.map((issue) => issue.key));

  return (
    <FormPage
      header={
        <PageHeader
          title="Create main agent"
          description="The four sections stay open. Only Review & create submits the agent."
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/main-agents" onClick={leave}>
                  Main agents
                </Link>
              </li>
              <li aria-current="page">Create</li>
            </ol>
          }
        />
      }
    >
      {issues.length > 0 ? (
        <InlineAlert tone="danger">
          <p>Complete the required fields before creating the agent.</p>
          <ul>
            {issues.map((issue) => (
              <li key={issue.key}>
                <Button variant="secondary" onClick={() => openField(issue.key)}>
                  {issue.message}
                </Button>
              </li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}
      <form className="ui-form" noValidate onSubmit={(event) => void create(event)}>
        <FormTabs label="Create main agent" tabs={tabs} value={tab} onChange={(id) => setTab(id as TabId)} />

        <div id="panel-business" role="tabpanel" aria-labelledby="tab-business" hidden={tab !== "business"}>
          <FormField id="field-countryCode" label="Registration country (required)">
            <Select
              id="field-countryCode"
              value={draft.countryCode}
              aria-invalid={invalid.has("countryCode")}
              onChange={(event) => update("countryCode", event.target.value)}
            >
              <option value="">Select a country</option>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </Select>
          </FormField>
          {regions.length > 0 ? (
            <FormField id="field-region" label="Region (required)">
              <Select
                id="field-region"
                value={draft.region}
                aria-invalid={invalid.has("region")}
                onChange={(event) => update("region", event.target.value)}
              >
                <option value="">Select a region</option>
                {(regions.includes(draft.region) || draft.region.trim().length === 0 ? regions : [draft.region, ...regions]).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          <RequirementNote gate={gate} checklist={checklist} documents={documents} />
          <FormField id="field-code" label="Agent code (required)">
            <input id="field-code" value={draft.code} aria-invalid={invalid.has("code")} onChange={(event) => update("code", event.target.value)} />
          </FormField>
          <FormField id="field-legalName" label="Legal name (required)">
            <input id="field-legalName" value={draft.legalName} aria-invalid={invalid.has("legalName")} onChange={(event) => update("legalName", event.target.value)} />
          </FormField>
          <FormField id="field-tradingName" label="Trading name (optional)">
            <input id="field-tradingName" value={draft.tradingName} onChange={(event) => update("tradingName", event.target.value)} />
          </FormField>
          <FormField id="field-registrationNumber" label={`Registration number ${numberRequired ? "(required)" : "(optional)"}`}>
            <input
              id="field-registrationNumber"
              value={draft.registrationNumber}
              aria-invalid={invalid.has("registrationNumber")}
              onChange={(event) => update("registrationNumber", event.target.value)}
            />
          </FormField>
        </div>

        <div id="panel-address" role="tabpanel" aria-labelledby="tab-address" hidden={tab !== "address"}>
          <FormField id="field-email" label="Business email (required)">
            <input id="field-email" type="email" value={draft.email} aria-invalid={invalid.has("email")} onChange={(event) => update("email", event.target.value)} autoComplete="email" />
          </FormField>
          <FormField id="field-phone" label="Phone (required)">
            <input id="field-phone" value={draft.phone} aria-invalid={invalid.has("phone")} onChange={(event) => update("phone", event.target.value)} autoComplete="tel" />
          </FormField>
          <FormField id="field-timezone" label="Timezone (required)">
            <input id="field-timezone" value={draft.timezone} aria-invalid={invalid.has("timezone")} onChange={(event) => update("timezone", event.target.value)} />
          </FormField>
          <FormField id="field-addressLine1" label="Address line 1 (required)">
            <input id="field-addressLine1" value={draft.addressLine1} aria-invalid={invalid.has("addressLine1")} onChange={(event) => update("addressLine1", event.target.value)} autoComplete="address-line1" />
          </FormField>
          <FormField id="field-addressLine2" label="Address line 2 (optional)">
            <input id="field-addressLine2" value={draft.addressLine2} onChange={(event) => update("addressLine2", event.target.value)} autoComplete="address-line2" />
          </FormField>
          <FormField id="field-locality" label="Locality (required)">
            <input id="field-locality" value={draft.locality} aria-invalid={invalid.has("locality")} onChange={(event) => update("locality", event.target.value)} autoComplete="address-level2" />
          </FormField>
          {regions.length === 0 ? (
            <FormField id="field-region" label="Region (optional)">
              <input id="field-region" value={draft.region} aria-invalid={invalid.has("region")} onChange={(event) => update("region", event.target.value)} />
            </FormField>
          ) : (
            <p className="ui-hint">Region is selected with the registration country.</p>
          )}
          <FormField id="field-postalCode" label="Postal code (optional)">
            <input id="field-postalCode" value={draft.postalCode} onChange={(event) => update("postalCode", event.target.value)} autoComplete="postal-code" />
          </FormField>
        </div>

        <div id="panel-administrator" role="tabpanel" aria-labelledby="tab-administrator" hidden={tab !== "administrator"}>
          <FormField id="field-administratorName" label="Administrator name (required)">
            <input id="field-administratorName" value={draft.administratorName} aria-invalid={invalid.has("administratorName")} onChange={(event) => update("administratorName", event.target.value)} autoComplete="name" />
          </FormField>
          <FormField id="field-administratorEmail" label="Administrator email (required)">
            <input id="field-administratorEmail" type="email" value={draft.administratorEmail} aria-invalid={invalid.has("administratorEmail")} onChange={(event) => update("administratorEmail", event.target.value)} autoComplete="email" />
          </FormField>
        </div>

        <div id="panel-review" role="tabpanel" aria-labelledby="tab-review" hidden={tab !== "review"}>
          {tabs
            .filter((item) => item.id !== "review")
            .map((item) => (
              <section key={item.id}>
                <h2>{item.label}</h2>
                <ul className="ui-review">
                  {fields
                    .filter((field) => field.tab === item.id)
                    .map((field) => (
                      <li key={field.key} className="ui-review-row">
                        <span>{field.label}</span>
                        <span>
                          {shown(field.key)} · {field.required ? "Required" : "Optional"}{" "}
                          <Button variant="secondary" onClick={() => openField(field.key)}>
                            {draft[field.key].trim().length > 0 ? "Edit" : "Complete"}
                          </Button>
                        </span>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          <section>
            <h2>Needed later for activation</h2>
            <RequirementNote gate={gate} checklist={checklist} documents={documents} />
          </section>
          {tab === "review" ? (
            <div className="ui-form-actions">
              <Button type="submit" name="create" disabled={pending || created !== null}>
                {pending ? "Creating..." : "Create main agent"}
              </Button>
            </div>
          ) : null}
        </div>
      </form>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {created?.deliveryStatus === "FAILED" ? (
        <p>
          <Link href={`/platform/main-agents/${created.id}`}>Resend invitation</Link>
        </p>
      ) : null}
      {created && created.deliveryStatus !== "FAILED" ? (
        <p>
          <Link href={`/platform/main-agents/${created.id}`}>Open the main agent</Link>
        </p>
      ) : null}
    </FormPage>
  );
}

function RequirementNote(props: {
  gate: ReturnType<typeof requirementGate>;
  checklist: ChecklistPreview | null;
  documents: ReturnType<typeof laterDocuments>;
}) {
  if (props.gate === "needs_country") {
    return (
      <p className="hint">
        Registration requirements, and the documents needed later for activation, cannot be determined until a country is selected.
      </p>
    );
  }
  if (props.gate === "needs_region") {
    return (
      <p className="hint">
        A published requirement for this country depends on the region. Registration requirements, and the documents needed later for activation, cannot be determined until that region is selected.
      </p>
    );
  }
  if (!props.checklist) {
    return <p className="hint">Loading the approved requirement for this jurisdiction.</p>;
  }
  if (props.checklist.outcome === "configuration_needed") {
    return (
      <p className="hint">
        No approved agent requirement is published for this jurisdiction. The registration number stays optional. Documents for activation cannot be listed.
      </p>
    );
  }
  const registrations = props.checklist.items.filter((item) => item.kind === "REGISTRATION");
  return (
    <div>
      <p>Creating the agent uses these registration rules:</p>
      <ul>
        {registrations.map((item) => (
          <li key={item.code}>
            {item.code.replaceAll("_", " ")} · {item.requirement === "REQUIRED" ? "Required" : item.requirement === "OPTIONAL" ? "Optional" : "Not applicable"}
          </li>
        ))}
      </ul>
      {props.checklist.noDocumentsRequired ? <p>This jurisdiction does not require documents for activation.</p> : null}
      {props.documents.length > 0 ? (
        <>
          <p>Documents are collected later, before activation:</p>
          <ul>
            {props.documents.map((item) => (
              <li key={item.code}>
                {item.code.replaceAll("_", " ")} · {item.requirement === "REQUIRED" ? "Required" : item.requirement === "OPTIONAL" ? "Optional" : "Not applicable"}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
