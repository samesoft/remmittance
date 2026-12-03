"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { apiRequest } from "../../../lib/api";
import { countryOptions, type CountryOption } from "../../../lib/countries";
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
  const router = useRouter();
  const registrationKey = useRef("");
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tab, setTab] = useState<TabId>("business");
  const [versions, setVersions] = useState<RequirementVersion[]>([]);
  const [checklist, setChecklist] = useState<ChecklistPreview | null>(null);
  const [issues, setIssues] = useState<ReturnType<typeof validateCreateAgent>>([]);
  const [focusKey, setFocusKey] = useState<keyof Draft | "">("");
  const [error, setError] = useState("");
  const [created, setCreated] = useState<CreatedAgent | null>(null);
  const [pending, setPending] = useState(false);
  const initial = useMemo(() => emptyDraft(), []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  useEffect(() => {
    registrationKey.current = crypto.randomUUID();
    setCountries(countryOptions());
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
    const next = field === "countryCode" ? value.toUpperCase() : field === "administratorUsername" ? value.toLowerCase() : value;
    setDraft((current) => ({ ...current, [field]: next }));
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
    if (tab !== "review" || !(submitter instanceof HTMLButtonElement) || submitter.name !== "create") {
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
    const body = { ...draft, confirmPassword: undefined };
    const result = await apiRequest<CreatedAgent>("/platform/main-agents", session.token, {
      method: "POST",
      headers: { "idempotency-key": registrationKey.current },
      body: JSON.stringify(body),
    });
    setPending(false);
    if (!result.ok) {
      setError(
        result.status === 409
          ? "The agent code or administrator username is already in use. The entries on this form are still here."
          : result.error,
      );
      return;
    }
    setCreated(result.data);
    router.push("/platform/main-agents");
  }

  function openSection(id: Exclude<TabId, "review">): void {
    const field = fields.find((item) => item.tab === id);
    setTab(id);
    if (field) {
      setFocusKey(field.key);
    }
  }

  const invalid = new Set(issues.map((issue) => issue.key));
  const reviewIssues = validateCreateAgent(draft, { regionRequired: regions.length > 0, registrationRequired: numberRequired });
  const countryName = countries.find((country) => country.code === draft.countryCode)?.name ?? draft.countryCode.trim();
  const address = composedAddress(draft);
  const passwordReady = draft.administratorPassword.length > 0 && draft.administratorPassword === draft.confirmPassword;
  const tradingName = draft.tradingName.trim();
  const registrationNumber = draft.registrationNumber.trim();

  return (
    <FormPage
      className="agent-create"
      header={
        <PageHeader
          title="Create main agent"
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
          <div className="agent-grid">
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
            <FormField id="field-code" label="Agent code (required)">
              <input id="field-code" value={draft.code} aria-invalid={invalid.has("code")} onChange={(event) => update("code", event.target.value)} />
            </FormField>
            {regions.length > 0 ? (
              <div className="agent-span">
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
              </div>
            ) : null}
            <div className="agent-span">
              <FormField id="field-legalName" label="Legal name (required)">
                <input id="field-legalName" value={draft.legalName} aria-invalid={invalid.has("legalName")} onChange={(event) => update("legalName", event.target.value)} />
              </FormField>
            </div>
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
            <div className="agent-span">
              <ActivationStatus gate={gate} checklist={checklist} documents={documents} />
            </div>
          </div>
        </div>

        <div id="panel-address" role="tabpanel" aria-labelledby="tab-address" hidden={tab !== "address"}>
          <div className="agent-grid">
            <div className="agent-span">
              <FormField id="field-email" label="Business email (required)">
                <input id="field-email" type="email" value={draft.email} aria-invalid={invalid.has("email")} onChange={(event) => update("email", event.target.value)} autoComplete="email" />
              </FormField>
            </div>
            <FormField id="field-phone" label="Phone (required)">
              <input id="field-phone" value={draft.phone} aria-invalid={invalid.has("phone")} onChange={(event) => update("phone", event.target.value)} autoComplete="tel" />
            </FormField>
            <FormField id="field-timezone" label="Timezone (required)">
              <input id="field-timezone" value={draft.timezone} aria-invalid={invalid.has("timezone")} onChange={(event) => update("timezone", event.target.value)} />
            </FormField>
            <div className="agent-span">
              <FormField id="field-addressLine1" label="Address line 1 (required)">
                <input id="field-addressLine1" value={draft.addressLine1} aria-invalid={invalid.has("addressLine1")} onChange={(event) => update("addressLine1", event.target.value)} autoComplete="address-line1" />
              </FormField>
            </div>
            <div className="agent-span">
              <FormField id="field-addressLine2" label="Address line 2 (optional)">
                <input id="field-addressLine2" value={draft.addressLine2} onChange={(event) => update("addressLine2", event.target.value)} autoComplete="address-line2" />
              </FormField>
            </div>
            <FormField id="field-locality" label="City (required)">
              <input id="field-locality" value={draft.locality} aria-invalid={invalid.has("locality")} onChange={(event) => update("locality", event.target.value)} autoComplete="address-level2" />
            </FormField>
            <FormField id="field-postalCode" label="Postal code (optional)">
              <input id="field-postalCode" value={draft.postalCode} onChange={(event) => update("postalCode", event.target.value)} autoComplete="postal-code" />
            </FormField>
            {regions.length === 0 ? (
              <div className="agent-span">
                <FormField id="field-region" label="Region (optional)">
                  <input id="field-region" value={draft.region} aria-invalid={invalid.has("region")} onChange={(event) => update("region", event.target.value)} />
                </FormField>
              </div>
            ) : (
              <p className="ui-hint agent-span">Region is selected with the registration country.</p>
            )}
          </div>
        </div>

        <div id="panel-administrator" role="tabpanel" aria-labelledby="tab-administrator" hidden={tab !== "administrator"}>
          <div className="agent-grid">
            <div className="agent-span">
              <FormField id="field-administratorName" label="Administrator name (required)">
                <input id="field-administratorName" value={draft.administratorName} aria-invalid={invalid.has("administratorName")} onChange={(event) => update("administratorName", event.target.value)} autoComplete="name" />
              </FormField>
            </div>
            <div className="agent-span">
              <FormField id="field-administratorUsername" label="Username (required)">
                <input id="field-administratorUsername" value={draft.administratorUsername} aria-invalid={invalid.has("administratorUsername")} onChange={(event) => update("administratorUsername", event.target.value)} autoComplete="off" />
              </FormField>
            </div>
            <FormField id="field-administratorPassword" label="Temporary password (required)">
              <input id="field-administratorPassword" type="password" value={draft.administratorPassword} aria-invalid={invalid.has("administratorPassword")} onChange={(event) => update("administratorPassword", event.target.value)} autoComplete="new-password" />
            </FormField>
            <FormField id="field-confirmPassword" label="Confirm temporary password (required)">
              <input id="field-confirmPassword" type="password" value={draft.confirmPassword} aria-invalid={invalid.has("confirmPassword")} onChange={(event) => update("confirmPassword", event.target.value)} autoComplete="new-password" />
            </FormField>
            <p className="ui-hint agent-span">No invitation is sent. The administrator signs in with this username and must change the temporary password.</p>
          </div>
        </div>

        <div id="panel-review" role="tabpanel" aria-labelledby="tab-review" hidden={tab !== "review"}>
          {reviewIssues.length > 0 ? (
            <section className="agent-needed" aria-labelledby="needed-before-creation">
              <h2 id="needed-before-creation">Needed before creation</h2>
              <ul>
                {reviewIssues.map((issue) => (
                  <li key={issue.key}>
                    <button type="button" className="agent-text-button" onClick={() => openField(issue.key)}>
                      {issue.message}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <ReviewSection title="Business & registration" label="Edit business and registration" onEdit={() => openSection("business")}>
            {draft.legalName.trim() ? <p className="agent-lead">{draft.legalName.trim()}</p> : null}
            <Joined
              items={[
                draft.code.trim() ? `Agent code: ${draft.code.trim()}` : "",
                countryName ? `Registration country: ${countryName}` : "",
              ]}
            />
            {tradingName ? <p>Trading name: {tradingName}</p> : null}
            {registrationVisible(checklist, registrationNumber) ? <p>Registration number: {registrationNumber}</p> : null}
          </ReviewSection>
          <ReviewSection title="Address & contact" label="Edit address and contact" onEdit={() => openSection("address")}>
            {address ? <p>{address}</p> : null}
            <Joined
              items={[
                draft.email.trim() ? `Business email: ${draft.email.trim()}` : "",
                draft.phone.trim() ? `Phone: ${draft.phone.trim()}` : "",
                draft.timezone.trim() ? `Timezone: ${draft.timezone.trim()}` : "",
              ]}
            />
          </ReviewSection>
          <ReviewSection title="Administrator" label="Edit administrator" onEdit={() => openSection("administrator")}>
            <Joined
              items={[
                draft.administratorName.trim(),
                draft.administratorUsername.trim() ? `Username: ${draft.administratorUsername.trim()}` : "",
              ]}
            />
            {passwordReady ? <p>Temporary password entered</p> : null}
          </ReviewSection>
          <ActivationStatus gate={gate} checklist={checklist} documents={documents} />
          <div className="ui-form-actions agent-actions">
            <Link className="ui-button ui-button-secondary" href="/platform/main-agents" onClick={leave}>
              Cancel
            </Link>
            <Button type="submit" name="create" disabled={pending || created !== null}>
              {pending ? "Creating..." : "Create main agent"}
            </Button>
          </div>
        </div>
      </form>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {created ? (
        <p>
          <Link href={`/platform/main-agents/${created.id}`}>Open the main agent</Link>
        </p>
      ) : null}
    </FormPage>
  );
}

function ReviewSection(props: { title: string; label: string; onEdit: () => void; children: ReactNode }) {
  return (
    <section className="agent-section">
      <div className="agent-review-head">
        <h2>{props.title}</h2>
        <button type="button" className="agent-text-button" aria-label={props.label} onClick={props.onEdit}>
          Edit
        </button>
      </div>
      <div className="agent-summary">{props.children}</div>
    </section>
  );
}

function Joined(props: { items: string[] }) {
  const items = props.items.map((item) => item.trim()).filter((item) => item.length > 0);
  if (items.length === 0) {
    return null;
  }
  return (
    <p>
      {items.map((item, index) => (
        <span key={item}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          {item}
        </span>
      ))}
    </p>
  );
}

function composedAddress(draft: Draft): string {
  const street = [draft.addressLine1, draft.addressLine2].map((part) => part.trim()).filter(Boolean).join(", ");
  const place = [draft.locality.trim(), draft.region.trim()].filter(Boolean).join(", ");
  const locality = [place, draft.postalCode.trim()].filter(Boolean).join(" ");
  return [street, locality].filter(Boolean).join(", ");
}

function registrationVisible(checklist: ChecklistPreview | null, value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  if (checklist?.outcome !== "ready") {
    return true;
  }
  const items = checklist.items.filter((item) => item.kind === "REGISTRATION");
  return items.length === 0 || items.some((item) => item.requirement !== "NOT_APPLICABLE");
}

function requirementLabel(requirement: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE"): string {
  if (requirement === "REQUIRED") {
    return "Required";
  }
  if (requirement === "OPTIONAL") {
    return "Optional";
  }
  return "Not applicable";
}

function ActivationStatus(props: {
  gate: ReturnType<typeof requirementGate>;
  checklist: ChecklistPreview | null;
  documents: ReturnType<typeof laterDocuments>;
}) {
  const summary = activationSummary(props.gate, props.checklist, props.documents);
  return (
    <div className="agent-status">
      <p>
        <span aria-hidden="true">ⓘ </span>
        {summary}
      </p>
      <details>
        <summary>Details</summary>
        <ActivationDetails gate={props.gate} checklist={props.checklist} documents={props.documents} />
      </details>
    </div>
  );
}

function activationSummary(
  gate: ReturnType<typeof requirementGate>,
  checklist: ChecklistPreview | null,
  documents: ReturnType<typeof laterDocuments>,
): string {
  if (gate === "needs_country") {
    return "Activation requirements need a registration country.";
  }
  if (gate === "needs_region") {
    return "Activation requirements need a region for this country.";
  }
  if (!checklist) {
    return "Loading activation requirements for this jurisdiction.";
  }
  if (checklist.outcome === "configuration_needed") {
    return "Activation requirements are not configured for this jurisdiction.";
  }
  if (checklist.noDocumentsRequired) {
    return "No documents are required later for activation.";
  }
  if (documents.some((item) => item.requirement === "REQUIRED")) {
    return "Documents are still needed before activation.";
  }
  if (documents.length > 0) {
    return "Optional documents can be collected before activation.";
  }
  return "Activation documents are not listed for this jurisdiction.";
}

function ActivationDetails(props: {
  gate: ReturnType<typeof requirementGate>;
  checklist: ChecklistPreview | null;
  documents: ReturnType<typeof laterDocuments>;
}) {
  if (props.gate === "needs_country") {
    return (
      <p>Registration requirements, and the documents needed later for activation, cannot be determined until a country is selected. Creating the agent does not authorize activation.</p>
    );
  }
  if (props.gate === "needs_region") {
    return (
      <p>A published requirement for this country depends on the region. Registration requirements, and the documents needed later for activation, cannot be determined until that region is selected. Creating the agent does not authorize activation.</p>
    );
  }
  if (!props.checklist) {
    return <p>Loading the approved requirement for this jurisdiction. Creating the agent does not authorize activation.</p>;
  }
  if (props.checklist.outcome === "configuration_needed") {
    return (
      <p>No approved agent requirement is published for this jurisdiction. The registration number stays optional. Documents for activation cannot be listed until a requirement is published. Creating the agent does not authorize activation.</p>
    );
  }
  const registrations = props.checklist.items.filter((item) => item.kind === "REGISTRATION");
  return (
    <>
      <p>Creating the record uses these registration rules. It does not authorize activation.</p>
      <ul>
        {registrations.map((item) => (
          <li key={item.code}>
            {item.code.replaceAll("_", " ")} · {requirementLabel(item.requirement)}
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
                {item.code.replaceAll("_", " ")} · {requirementLabel(item.requirement)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
