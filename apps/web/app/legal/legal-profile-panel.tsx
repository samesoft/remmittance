"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api";
import { useCityCatalog } from "../lib/city-catalog";
import { useCountryCatalog, withSelectedCountry } from "../lib/country-catalog";
import { Button, FieldCaption, InlineAlert, StatusBadge } from "../ui/components";
import { LoadingState } from "../ui/states";
import { statusTone } from "../ui/status";
import { useSaveLock } from "../ui/use-save-lock";

type Item = {
  kind: string;
  code: string;
  requirement: string;
  appliesBecause: string;
  missing: boolean;
};

type Setup = {
  displayStatus: string;
  canEdit: boolean;
  canReview: boolean;
  countryFromMainAgent?: boolean;
  receiptName: string | null;
  approvedLegalName: string | null;
  draft: {
    legalName: string | null;
    tradingName: string | null;
    outletName: string | null;
    legalRelationship: string | null;
    email: string | null;
    phone: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    region: string | null;
    postalCode: string | null;
    countryCode: string | null;
    operatingCountry: string | null;
  };
  checklist: {
    outcome: string;
    noDocumentsRequired: boolean;
    expiryRestriction: string;
    needed?: string | null;
    items: Item[];
  };
  registrations: Array<{ id: string; registrationType: string; identifier: string; expiresOn: string | null }>;
  documents: Array<{ id: string; documentCode: string; scanStatus: string }>;
};

type Props = {
  token: string;
  path: string;
  kind: "main" | "sub";
};

const readyProfiles = new Map<string, Setup>();
const profileRequests = new Map<string, Promise<Awaited<ReturnType<typeof apiRequest<Setup>>>>>();

function profileKey(token: string, path: string): string {
  return `${token}\n${path}`;
}

function loadLegalProfile(token: string, path: string) {
  const key = profileKey(token, path);
  const pending = profileRequests.get(key);
  if (pending) {
    return pending;
  }
  const request = apiRequest<Setup>(path, token).then((result) => {
    if (result.ok) {
      readyProfiles.set(key, result.data);
    }
    return result;
  });
  profileRequests.set(key, request);
  void request.finally(() => {
    if (profileRequests.get(key) === request) {
      profileRequests.delete(key);
    }
  });
  return request;
}

export function prefetchLegalProfile(token: string, path: string): void {
  if (token) {
    void loadLegalProfile(token, path);
  }
}

export function LegalProfilePanel({ token, path, kind }: Props) {
  const catalog = useCountryCatalog(token);
  const [setup, setSetup] = useState<Setup | null>(() => (token ? readyProfiles.get(profileKey(token, path)) ?? null : null));
  const cityCatalog = useCityCatalog(token, setup?.draft.countryCode ?? "");

  useEffect(() => {
    if (!setup || !cityCatalog.ready) {
      return;
    }
    const current = setup.draft.locality ?? "";
    if (!current) {
      return;
    }
    const match = cityCatalog.cities.find((city) => sameCity(city.name, current));
    if (match?.name === current) {
      return;
    }
    setSetup({ ...setup, draft: { ...setup.draft, locality: match?.name ?? "" } });
  }, [cityCatalog.cities, cityCatalog.ready, setup]);
  const countries = withSelectedCountry(withSelectedCountry(catalog, setup?.draft.countryCode), setup?.draft.operatingCountry);
  const [error, setError] = useState("");
  const [fileCode, setFileCode] = useState("");
  const saveLock = useSaveLock();

  async function load(): Promise<void> {
    readyProfiles.delete(profileKey(token, path));
    const result = await apiRequest<Setup>(path, token);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    readyProfiles.set(profileKey(token, path), result.data);
    setSetup(result.data);
    setError("");
  }

  useEffect(() => {
    if (!token) {
      return;
    }
    const cached = readyProfiles.get(profileKey(token, path));
    if (cached) {
      setSetup(cached);
      setError("");
      return;
    }
    let active = true;
    void loadLegalProfile(token, path).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSetup(result.data);
      setError("");
    });
    return () => {
      active = false;
    };
  }, [token, path]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!setup) {
      return;
    }
    const draft =
      setup.draft.legalRelationship === "BRANCH_OF_MAIN_AGENT" ? { ...setup.draft, legalName: null } : setup.draft;
    await saveLock.run(async () => {
      const result = await apiRequest<Setup>(path, token, {
        method: "PUT",
        body: JSON.stringify(draft),
      });
      if (!result.ok) {
        setError(profileFailure(result, setup ? configurationText(kind, setup, countries) : ""));
        return;
      }
      setSetup(result.data);
      setError("");
    }, "draft");
  }

  async function addRegistration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await saveLock.run(async () => {
      const result = await apiRequest<Setup>(`${path}/registrations`, token, {
        method: "POST",
        body: JSON.stringify({
          registrationType: String(form.get("registrationType") ?? ""),
          issuingAuthority: String(form.get("issuingAuthority") ?? ""),
          identifier: String(form.get("identifier") ?? ""),
          expiresOn: String(form.get("expiresOn") ?? "") || null,
        }),
      });
      if (!result.ok) {
        setError(profileFailure(result, setup ? configurationText(kind, setup, countries) : ""));
        return;
      }
      setSetup(result.data);
      setError("");
    }, "registration");
  }

  async function upload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return;
    }
    await saveLock.run(async () => {
    const opened = await apiRequest<{ documentId: string; uploadToken: string }>(
      `${path.replace("/legal-setup", "")}/agent-documents`,
      token,
      {
        method: "POST",
        body: JSON.stringify({
          documentCode: fileCode,
          fileName: file.name,
          contentType: file.type,
          byteSize: file.size,
        }),
      },
    );
    if (!opened.ok) {
      setError(profileFailure(opened, setup ? configurationText(kind, setup, countries) : ""));
      return;
    }
    const bytes = await file.arrayBuffer();
    const stored = await apiRequest<{ scanStatus: string }>("/agent-document-uploads", token, {
      method: "PUT",
      body: bytes,
      headers: { "content-type": file.type, "upload-token": opened.data.uploadToken },
    });
    if (!stored.ok) {
      setError(profileFailure(stored, setup ? configurationText(kind, setup, countries) : ""));
      return;
    }
    await load();
    }, "upload");
  }

  async function post(suffix: string, body: unknown, key: string): Promise<void> {
    await saveLock.run(async () => {
      const result = await apiRequest<Setup>(`${path}${suffix}`, token, {
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!result.ok) {
        setError(profileFailure(result, setup ? configurationText(kind, setup, countries) : ""));
        return;
      }
      setSetup(result.data);
      setError("");
    }, key);
  }

  if (!setup) {
    return error ? <p>{error}</p> : <LoadingState label="Loading the legal profile." />;
  }
  const draft = setup.draft;
  const usesMainIdentity = kind === "sub" && draft.legalRelationship === "BRANCH_OF_MAIN_AGENT";
  const identityMode = usesMainIdentity ? "optional" : "required";
  const documentsRequested = setup.checklist.items.filter((item) => item.kind === "DOCUMENT");
  const registrationsRequested = setup.checklist.items.filter((item) => item.kind === "REGISTRATION");
  const missing = setup.checklist.items.filter((item) => item.missing);
  const configurationMessage = configurationText(kind, setup, countries);
  const alertText = error && error !== "configuration_needed" ? error : configurationMessage || error;

  return (
    <section className="legal-profile">
      <p>
        Status: <StatusBadge tone={statusTone(setup.displayStatus)}>{setup.displayStatus}</StatusBadge>
      </p>
      {setup.receiptName ? <p>Receipt name: {setup.receiptName}</p> : <p>Receipt name stays on the last approved profile.</p>}
      {setup.approvedLegalName && draft.legalName && draft.legalName !== setup.approvedLegalName ? (
        <p>The draft name is waiting for review. Receipts keep {setup.approvedLegalName}.</p>
      ) : null}
      {alertText ? <InlineAlert tone="danger">{alertText}</InlineAlert> : null}
      <form className="ui-form" onSubmit={(event) => void save(event)}>
        <p className="field-note">Fields marked * are required before this profile can be submitted. Saving a draft does not require them.</p>
        {kind === "sub" ? (
          <label>
            <FieldCaption mode="required">Legal relationship</FieldCaption>
            <select
              aria-required="true"
              value={draft.legalRelationship ?? ""}
              onChange={(event) => {
                const legalRelationship = event.target.value || null;
                setSetup({
                  ...setup,
                  draft: {
                    ...draft,
                    legalRelationship,
                    legalName: legalRelationship === "BRANCH_OF_MAIN_AGENT" ? null : draft.legalName,
                  },
                });
              }}
            >
              <option value="">Choose</option>
              <option value="BRANCH_OF_MAIN_AGENT">Branch of the main agent</option>
              <option value="SEPARATELY_REGISTERED_SUB_AGENT">Separately registered</option>
            </select>
          </label>
        ) : null}
        {kind === "sub" ? (
          <label>
            <FieldCaption mode="required">Outlet name</FieldCaption>
            <input aria-required="true" value={draft.outletName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, outletName: event.target.value } })} />
          </label>
        ) : null}
        {draft.legalRelationship !== "BRANCH_OF_MAIN_AGENT" ? (
          <label>
            <FieldCaption mode={identityMode}>Legal name</FieldCaption>
            <input aria-required={identityMode === "required"} value={draft.legalName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, legalName: event.target.value } })} />
          </label>
        ) : (
          <p>This outlet uses the main agent's legal identity. Its own permit can still be recorded.</p>
        )}
        <label>
          <FieldCaption mode="optional">Trading name</FieldCaption>
          <input value={draft.tradingName ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, tradingName: event.target.value } })} />
        </label>
        <label>
          <FieldCaption mode={identityMode}>Email</FieldCaption>
          <input aria-required={identityMode === "required"} value={draft.email ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, email: event.target.value } })} />
        </label>
        <label>
          <FieldCaption mode={identityMode}>Phone</FieldCaption>
          <input aria-required={identityMode === "required"} value={draft.phone ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, phone: event.target.value } })} />
        </label>
        <label>
          <FieldCaption mode="required">Address</FieldCaption>
          <input aria-required="true" value={draft.addressLine1 ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, addressLine1: event.target.value } })} />
        </label>
        <label>
          <FieldCaption mode="required">{kind === "sub" ? "Operating country" : "Registration country"}</FieldCaption>
          {kind === "sub" && setup.countryFromMainAgent ? (
            <>
              <input
                readOnly
                aria-readonly="true"
                value={
                  draft.countryCode
                    ? `${countries.find((option) => option.code === draft.countryCode)?.name ?? draft.countryCode} (${draft.countryCode})`
                    : ""
                }
              />
              <span className="field-note">Comes from the main agent.</span>
            </>
          ) : (
            <select
              aria-required="true"
              value={draft.countryCode ?? ""}
              onChange={(event) => setSetup({ ...setup, draft: { ...draft, countryCode: event.target.value, locality: "" } })}
            >
              <option value="">Not set</option>
              {countries.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
          )}
        </label>
        <label>
          <FieldCaption mode="required">City</FieldCaption>
          <select
            aria-required="true"
            value={cityCatalog.cities.find((city) => sameCity(city.name, draft.locality ?? ""))?.name ?? ""}
            disabled={!draft.countryCode || !cityCatalog.ready}
            onChange={(event) => {
              const city = cityCatalog.cities.find((item) => item.name === event.target.value);
              setSetup({ ...setup, draft: { ...draft, locality: city?.name ?? "" } });
            }}
          >
            <option value="">{draft.countryCode ? (cityCatalog.ready ? "Choose a city" : "Loading cities") : "Choose a country first"}</option>
            {cityCatalog.cities.map((city) => (
              <option key={city.id} value={city.name}>{city.name}</option>
            ))}
          </select>
          <span className="field-note">{cityHint(draft.countryCode, cityCatalog.ready, cityCatalog.cities.length)}</span>
        </label>
        <label>
          <FieldCaption mode="optional">Region</FieldCaption>
          <input value={draft.region ?? ""} onChange={(event) => setSetup({ ...setup, draft: { ...draft, region: event.target.value } })} />
        </label>
        {kind === "main" ? (
          <label>
            <FieldCaption mode="optional">Operating country</FieldCaption>
            <select
              value={draft.operatingCountry ?? ""}
              onChange={(event) => setSetup({ ...setup, draft: { ...draft, operatingCountry: event.target.value || null } })}
            >
              <option value="">Not set</option>
              {countries.map((option) => (
                <option key={option.code} value={option.code}>{option.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        {setup.canEdit ? (
          <Button type="submit" pending={saveLock.busy("draft")} disabled={saveLock.pending}>
            {saveLock.busy("draft") ? "Saving..." : "Save draft"}
          </Button>
        ) : null}
      </form>
      <h3>Checklist</h3>
      {setup.checklist.outcome === "setup_required" ? (
        <p>
          {kind === "sub"
            ? "The country comes from the main agent. Choose the legal relationship."
            : "Choose the country and, for an outlet, the legal relationship."}
        </p>
      ) : null}
      {configurationMessage ? <p>{configurationMessage}</p> : null}
      {setup.checklist.noDocumentsRequired ? <p>This jurisdiction has an approved rule that no documents are required.</p> : null}
      {missing.length > 0 ? <p>Missing: {missing.map((item) => item.code).join(", ")}</p> : null}
      <ul>
        {setup.checklist.items.map((item) => (
          <li key={`${item.kind}-${item.code}`}>
            {item.code} · {item.requirement.toLowerCase()} · applies because of {item.appliesBecause.toLowerCase()}
            {item.missing ? " · missing" : ""}
          </li>
        ))}
      </ul>
      {setup.canEdit && registrationsRequested.length > 0 ? (
        <form className="ui-form" onSubmit={(event) => void addRegistration(event)}>
          <label>
            <FieldCaption mode="required">Registration</FieldCaption>
            <select name="registrationType" defaultValue={registrationsRequested[0]?.code} required>
              {registrationsRequested.map((item) => (
                <option key={item.code} value={item.code}>{item.code}</option>
              ))}
            </select>
          </label>
          <label>
            <FieldCaption mode="required">Issuing authority</FieldCaption>
            <input name="issuingAuthority" required />
          </label>
          <label>
            <FieldCaption mode="required">Identifier</FieldCaption>
            <input name="identifier" required />
          </label>
          <label>
            <FieldCaption mode="optional">Expiry</FieldCaption>
            <input name="expiresOn" type="date" />
          </label>
          <Button type="submit" pending={saveLock.busy("registration")} disabled={saveLock.pending}>
            {saveLock.busy("registration") ? "Saving..." : "Save registration"}
          </Button>
        </form>
      ) : null}
      {setup.registrations.map((row) => (
        <p key={row.id}>{row.registrationType} {row.identifier}{row.expiresOn ? ` · expires ${row.expiresOn}` : ""}</p>
      ))}
      {setup.canEdit && documentsRequested.length > 0 && !setup.checklist.noDocumentsRequired ? (
        <form className="ui-form" onSubmit={(event) => void upload(event)}>
          <label>
            <FieldCaption mode="required">Evidence</FieldCaption>
            <select value={fileCode} required onChange={(event) => setFileCode(event.target.value)}>
              <option value="">Choose</option>
              {documentsRequested.map((item) => (
                <option key={item.code} value={item.code}>{item.code}</option>
              ))}
            </select>
          </label>
          <label>
            <FieldCaption mode="required">File</FieldCaption>
            <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required />
          </label>
          <Button type="submit" pending={saveLock.busy("upload")} disabled={saveLock.pending}>
            {saveLock.busy("upload") ? "Saving..." : "Upload evidence"}
          </Button>
        </form>
      ) : null}
      {setup.documents.map((row) => (
        <p key={row.id}>{row.documentCode} · {row.scanStatus}</p>
      ))}
      {setup.checklist.expiryRestriction === "BLOCK_NEW_TRANSFERS" ? (
        <p>An expired required permit blocks new transfers. Earlier transfers stay on record.</p>
      ) : null}
      {setup.canEdit ? (
        <>
          {setup.checklist.outcome === "ready" ? <p>You can approve this profile after you submit it.</p> : null}
          <Button pending={saveLock.busy("submit")} disabled={saveLock.pending} onClick={() => void post("/submission", undefined, "submit")}>
            {saveLock.busy("submit") ? "Saving..." : "Submit"}
          </Button>
        </>
      ) : null}
      {setup.canReview ? (
        <div className="ui-form-actions">
          <Button pending={saveLock.busy("approve")} disabled={saveLock.pending} onClick={() => void post("/decision", { decision: "APPROVED" }, "approve")}>
            {saveLock.busy("approve") ? "Saving..." : "Approve"}
          </Button>
          <Button variant="secondary" pending={saveLock.busy("changes")} disabled={saveLock.pending} onClick={() => void post("/decision", { decision: "CHANGES_REQUESTED", note: "Please correct the profile." }, "changes")}>
            {saveLock.busy("changes") ? "Saving..." : "Request changes"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function sameCity(left: string, right: string): boolean {
  return left.trim().replace(/\s+/g, " ").toLowerCase() === right.trim().replace(/\s+/g, " ").toLowerCase();
}

function configurationText(kind: "main" | "sub", setup: Setup, countries: Array<{ code: string; name: string }>): string {
  if (setup.checklist.outcome !== "configuration_needed") {
    return "";
  }
  const server = setup.checklist.needed?.trim() ?? "";
  if (server && server !== "configuration_needed" && !server.startsWith("Needed configuration:")) {
    return server;
  }
  const draft = setup.draft;
  const outlet = kind === "sub";
  const separate = draft.legalRelationship === "SEPARATELY_REGISTERED_SUB_AGENT";
  const entity = outlet ? "Sub-agent" : "Main agent";
  const basis = outlet && !separate ? "Outlet operation" : "Business registration";
  const relationship = !outlet ? "" : separate ? ", Legal relationship Separately registered" : ", Legal relationship Branch of the main agent";
  const code = draft.countryCode ?? "";
  const countryName = countries.find((option) => option.code === code)?.name;
  const place = countryName && code ? `${countryName} (${code})` : code || "the registration country";
  return `This profile cannot be submitted. No published agent requirement matches ${place}. In Agent requirements, publish one default with Country left blank, Entity ${entity}, Basis ${basis}${relationship}, and Region left blank. That default covers every country. A country rule replaces it only where that country differs. A draft does not count until you publish it. City and operating country are not part of this match.`;
}

const profileFailureText: Record<string, string> = {
  incomplete: "This profile is still incomplete. Fill every required field and every checklist item marked missing, then submit again.",
  pending_review: "This profile is already waiting for review.",
  setup_required: "Choose the country before submitting this profile.",
  invalid_profile: "The profile could not be saved. Check the required fields and try again.",
  invalid_registration: "The registration could not be saved. Check the authority and identifier.",
  invalid_document: "The file could not be saved. Use a PDF, JPEG, or PNG under 10 MB.",
  not_applicable: "That item does not apply to the published requirement for this profile.",
  parent_registration_duplicated: "That registration identifier is already used by the main agent.",
  branch_uses_parent_identity: "A branch of the main agent uses the main agent's legal name.",
  forbidden: "You do not have permission to change this profile.",
  not_found: "This profile could not be found.",
  unavailable: "The server could not be reached. Try again.",
};

function profileFailure(result: { error: string; message?: string }, needed: string): string {
  const message = result.message?.trim() ?? "";
  if (result.error === "configuration_needed") {
    if (message && message !== "configuration_needed" && !message.startsWith("Needed configuration:")) {
      return message;
    }
    return needed || "No published agent requirement matches this profile. Publish one in Agent requirements, then submit again.";
  }
  if (message && message !== result.error) {
    return message;
  }
  return profileFailureText[result.error] ?? result.error;
}

function cityHint(countryCode: string | null, ready: boolean, count: number): string {
  if (!countryCode) {
    return "Choose a country first. The list is the cities saved for that country.";
  }
  if (!ready) {
    return "Loading the cities saved for this country.";
  }
  if (count === 0) {
    return "No city is listed for this country.";
  }
  return "Cities saved for this country.";
}
