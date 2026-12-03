"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  branchCreateErrors,
  branchCreateFields,
  callingCountries,
  firstBranchField,
  outletCreateContext,
  phoneExample,
  type BranchCreateBody,
  type BranchCreateField,
  type CallingCountry,
  type OutletCreateContext,
} from "@remit/contracts";
import { apiRequest } from "../../../lib/api";
import { countryOptions, type CountryOption } from "../../../lib/countries";
import { useSession } from "../../../lib/session";
import { readMembershipId } from "../../../lib/workspace";
import { Button, FormField, FormTabs, InlineAlert, PageHeader } from "../../../ui/components";
import { PhoneField } from "../../../ui/phone-field";
import { FormPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";
import { SearchSelect, type SearchOption } from "../../../ui/search-select";

type Address = {
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
};

type BranchList = {
  mainAgentName: string;
  mainAgentAddress: Address;
};

type CreatedBranch = {
  invitationStatus: string;
};

const emptyAddress: Address = {
  addressLine1: "",
  addressLine2: "",
  locality: "",
  region: "",
  postalCode: "",
  countryCode: "",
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
  administratorUsername: "",
  administratorPassword: "",
  confirmPassword: "",
};

type BranchTab = "branch" | "address";

const branchTabFields = new Set<BranchCreateField>([
  "code",
  "name",
  "timezone",
  "administratorName",
  "administratorUsername",
  "administratorPassword",
  "confirmPassword",
  "administratorEmail",
  "email",
  "phone",
]);

function tabForField(field: string): BranchTab | null {
  if (branchTabFields.has(field as BranchCreateField)) {
    return "branch";
  }
  if (
    field === "countryCode" ||
    field === "addressLine1" ||
    field === "addressLine2" ||
    field === "locality" ||
    field === "region" ||
    field === "postalCode"
  ) {
    return "address";
  }
  return null;
}

export default function CreateBranchPage() {
  const session = useSession();
  const router = useRouter();
  const registrationKey = useRef("");
  const phoneCountryTouched = useRef(false);
  const [listed, setListed] = useState<BranchList | null>(null);
  const [form, setForm] = useState(empty);
  const [phoneCountry, setPhoneCountry] = useState("");
  const [copyAddress, setCopyAddress] = useState(false);
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [calling, setCalling] = useState<CallingCountry[]>([]);
  const [zones, setZones] = useState<SearchOption[]>([{ value: "UTC", label: "UTC" }]);
  const [outlet, setOutlet] = useState<OutletCreateContext | null>(null);
  const [outletState, setOutletState] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");
  const [tab, setTab] = useState<BranchTab>("branch");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);
  const [focusId, setFocusId] = useState("");
  const countryRequest = useRef("");

  useEffect(() => {
    registrationKey.current = crypto.randomUUID();
    setCountries(countryOptions());
    setCalling(callingCountries());
    const supported = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    const names = supported.includes("UTC") ? supported : ["UTC", ...supported];
    setZones(names.map((zone) => ({ value: zone, label: zone })));
  }, []);

  useEffect(() => {
    if (entryPreview) {
      const membership = session.principal?.memberships.find(
        (item) => item.role === "MAIN_ADMIN" || item.role === "MAIN_AGENT_ADMIN",
      );
      setListed({
        mainAgentName: membership?.businessName || "Name unavailable",
        mainAgentAddress: emptyAddress,
      });
      return;
    }
    if (!session.token || !readMembershipId()) {
      return;
    }
    void apiRequest<BranchList>("/agent/sub-agents", session.token, {
      headers: { "x-membership-id": readMembershipId() },
    }).then((result) => {
      if (result.ok) {
        setListed(result.data);
      }
    });
  }, [session.token, session.principal]);

  useEffect(() => {
    if (!focusId) {
      return;
    }
    document.getElementById(focusId)?.focus();
    setFocusId("");
  }, [focusId, tab]);

  useEffect(() => {
    if (entryPreview || !session.token || !/^[A-Z]{2}$/.test(form.countryCode)) {
      countryRequest.current = "";
      setOutlet(null);
      setOutletState("idle");
      return;
    }
    const countryChanged = countryRequest.current !== form.countryCode;
    countryRequest.current = form.countryCode;
    if (countryChanged) {
      setOutlet(null);
      setOutletState("loading");
    }
    const params = new URLSearchParams({ country: form.countryCode });
    if (form.region.trim()) {
      params.set("region", form.region.trim());
    }
    let cancel = false;
    void apiRequest<OutletCreateContext>(`/agent/sub-agents/outlet-requirements?${params.toString()}`, session.token, {
      headers: { "x-membership-id": readMembershipId() },
    }).then((result) => {
      if (cancel) {
        return;
      }
      if (result.ok) {
        setOutlet(result.data);
        setOutletState("ready");
      } else {
        setOutlet(null);
        setOutletState("unavailable");
      }
    });
    return () => {
      cancel = true;
    };
  }, [form.countryCode, form.region, session.token]);

  const inheritedCountry = listed?.mainAgentAddress.countryCode.trim().toUpperCase() ?? "";
  const countryFromMainAgent = /^[A-Z]{2}$/.test(inheritedCountry);

  useEffect(() => {
    if (!countryFromMainAgent) {
      return;
    }
    setForm((current) => (current.countryCode === inheritedCountry ? current : { ...current, countryCode: inheritedCountry }));
    if (!phoneCountryTouched.current) {
      setPhoneCountry((current) => current || inheritedCountry);
    }
  }, [countryFromMainAgent, inheritedCountry]);

  const publishedRegions = outlet?.publishedRegions ?? [];
  const rules = useMemo(
    () => branchCreateFields({ copyMainAgentAddress: copyAddress, publishedRegions }),
    [copyAddress, publishedRegions],
  );
  const example = phoneExample(phoneCountry);
  const fallback = outletCreateContext([], form.countryCode, form.region);
  const laterNote =
    outletState === "loading"
      ? "Checking the published outlet rules for this country. Registrations and documents are not required to create the branch."
      : outletState === "unavailable"
        ? "The activation checklist could not be loaded. Registrations and documents are not required to create the branch."
        : outlet?.note ?? fallback.note;
  const later = outletState === "ready" ? outlet?.later ?? [] : [];
  const parentName = listed?.mainAgentName ?? "this main agent";

  function rule(key: BranchCreateField) {
    return rules.find((item) => item.key === key) ?? { required: false, optional: false };
  }

  function reveal(field: BranchCreateField): void {
    const next = tabForField(field);
    if (next) {
      setTab(next);
    }
    setFocusId(`field-${field}`);
  }

  function tabLabel(id: BranchTab, label: string): string {
    const count = Object.entries(errors).filter(([key, message]) => message && tabForField(key) === id).length;
    return count > 0 ? `${label} (${count})` : label;
  }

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

  function updateCountry(value: string): void {
    const country = value.toUpperCase();
    update("countryCode", country);
    if (!phoneCountryTouched.current && form.phone.trim().length === 0) {
      setPhoneCountry(country);
    }
  }

  function addressStarted(): boolean {
    return [form.countryCode, form.addressLine1, form.addressLine2, form.locality, form.region, form.postalCode].some(
      (value) => value.trim().length > 0,
    );
  }

  function useParentAddress(): void {
    if (!listed) {
      return;
    }
    const parent = listed.mainAgentAddress;
    if (!parent.addressLine1.trim() || !parent.locality.trim() || !parent.countryCode.trim()) {
      setFormError("This main agent has no address to copy.");
      return;
    }
    if (addressStarted() && !copyAddress && !window.confirm("Replace the address you entered with the main-agent address?")) {
      return;
    }
    const country = parent.countryCode.trim().toUpperCase();
    setCopyAddress(true);
    setFormError("");
    setForm((current) => ({ ...current, ...parent, countryCode: country }));
    if (!phoneCountryTouched.current && form.phone.trim().length === 0) {
      setPhoneCountry(country);
    }
  }

  function payload(): BranchCreateBody {
    const { confirmPassword, ...fields } = form;
    return {
      ...fields,
      confirmPassword,
      phoneCountry: phoneCountry || undefined,
      copyMainAgentAddress: copyAddress,
    };
  }

  function described(id: string, hint: boolean): string | undefined {
    return [hint ? `${id}-hint` : "", errors[id.replace("field-", "")] ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  }

  function blurPhone(): void {
    const message = branchCreateErrors(payload(), publishedRegions).phone;
    setErrors((current) => {
      const next = { ...current };
      if (message) {
        next.phone = message;
      } else {
        delete next.phone;
      }
      return next;
    });
  }

  function cancel(): void {
    const dirty =
      copyAddress ||
      phoneCountry.length > 0 ||
      Object.entries(form).some(([key, value]) => value !== empty[key as keyof typeof empty]);
    if (dirty && !window.confirm("Leave this form? The entries you typed will be discarded.")) {
      return;
    }
    router.push("/agent/sub-agents");
  }

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const request = payload();
    const found = branchCreateErrors(request, publishedRegions);
    setErrors(found);
    setSubmitted(true);
    setFormError("");
    const first = firstBranchField(found);
    if (first) {
      reveal(first);
      return;
    }
    if (entryPreview) {
      setFormError("This preview does not create branches.");
      return;
    }
    setPending(true);
    const result = await apiRequest<CreatedBranch>("/agent/sub-agents", session.token, {
      method: "POST",
      headers: {
        "x-membership-id": readMembershipId(),
        "idempotency-key": registrationKey.current,
      },
      body: JSON.stringify({ ...request, confirmPassword: undefined }),
    });
    setPending(false);
    if (!result.ok) {
      const next = { ...(result.fields ?? {}) };
      if (result.field === "code") {
        next.code = result.message ?? "This branch code is already used under this main agent.";
      }
      if (Object.keys(next).length > 0) {
        setErrors(next);
        const field = firstBranchField(next);
        if (field) {
          reveal(field);
        }
        return;
      }
      setFormError("The branch could not be saved. The values you entered are still here.");
      return;
    }
    router.push("/agent/sub-agents?created=signin");
  }

  const countryChoices = countries.map((country) => ({ value: country.code, label: `${country.name} (${country.code})` }));
  const regionRule = rule("region");
  const phoneHint = example ? `Example: ${example}` : "Choose a calling country to see an example.";

  return (
    <FormPage
      className="agent-create branch-create"
      header={
        <PageHeader
          title="Create branch"
          description={`Branch of ${parentName}`}
          breadcrumb={
            <ol>
              <li>
                <Link href="/agent/sub-agents">Sub-agents</Link>
              </li>
              <li aria-current="page">Create branch</li>
            </ol>
          }
        />
      }
    >
      {submitted && Object.keys(errors).length > 0 ? (
        <InlineAlert tone="danger">Some fields need attention. The values you entered are still here.</InlineAlert>
      ) : null}
      {formError ? <InlineAlert tone="danger">{formError}</InlineAlert> : null}
      <form className="ui-form" noValidate onSubmit={(event) => void create(event)}>
        <p id="required-note" className="branch-note">
          Fields marked * are required.
        </p>
        <FormTabs
          label="Create branch"
          tabs={[
            { id: "branch", label: tabLabel("branch", "Branch") },
            { id: "address", label: tabLabel("address", "Address") },
          ]}
          value={tab}
          onChange={(id) => setTab(id as BranchTab)}
        />
        <div id="panel-branch" role="tabpanel" aria-labelledby="tab-branch" hidden={tab !== "branch"}>
          <div className="agent-grid">
            <FormField id="field-code" label="Branch code" required={rule("code").required} error={errors.code}>
              <input id="field-code" value={form.code} onChange={(event) => update("code", event.target.value)} />
            </FormField>
            <FormField id="field-name" label="Branch name" required={rule("name").required} error={errors.name}>
              <input id="field-name" value={form.name} onChange={(event) => update("name", event.target.value)} />
            </FormField>
            <FormField
              id="field-timezone"
              label="Timezone"
              required={rule("timezone").required}
              error={errors.timezone}
            >
              <SearchSelect
                id="field-timezone"
                value={form.timezone}
                options={zones}
                placeholder="Select a timezone"
                required={rule("timezone").required}
                invalid={Boolean(errors.timezone)}
                describedBy={errors.timezone ? "field-timezone-error" : undefined}
                onChange={(value) => update("timezone", value)}
              />
            </FormField>
            <FormField
              id="field-administratorName"
              label="Administrator name"
              required={rule("administratorName").required}
              error={errors.administratorName}
            >
              <input
                id="field-administratorName"
                value={form.administratorName}
                autoComplete="name"
                onChange={(event) => update("administratorName", event.target.value)}
              />
            </FormField>
            <FormField
              id="field-administratorUsername"
              label="Username"
              required
              hint="No invitation is sent. They sign in with this username and must change the temporary password."
              error={errors.administratorUsername}
            >
              <input
                id="field-administratorUsername"
                value={form.administratorUsername}
                autoComplete="off"
                onChange={(event) => update("administratorUsername", event.target.value)}
              />
            </FormField>
            <FormField
              id="field-administratorPassword"
              label="Temporary password"
              required
              error={errors.administratorPassword}
            >
              <input
                id="field-administratorPassword"
                type="password"
                value={form.administratorPassword}
                autoComplete="new-password"
                onChange={(event) => update("administratorPassword", event.target.value)}
              />
            </FormField>
            <FormField
              id="field-confirmPassword"
              label="Confirm temporary password"
              required
              error={errors.confirmPassword}
            >
              <input
                id="field-confirmPassword"
                type="password"
                value={form.confirmPassword}
                autoComplete="new-password"
                onChange={(event) => update("confirmPassword", event.target.value)}
              />
            </FormField>
            <FormField
              id="field-administratorEmail"
              label="Administrator email"
              optional
              error={errors.administratorEmail}
            >
              <input
                id="field-administratorEmail"
                type="email"
                value={form.administratorEmail}
                autoComplete="email"
                onChange={(event) => update("administratorEmail", event.target.value)}
              />
            </FormField>
            <FormField id="field-email" label="Business email" optional error={errors.email}>
              <input
                id="field-email"
                type="email"
                value={form.email}
                autoComplete="email"
                onChange={(event) => update("email", event.target.value)}
              />
            </FormField>
            <div className="agent-span">
              <FormField id="field-phone" label="Business phone" required={rule("phone").required} hint={phoneHint} error={errors.phone}>
                <PhoneField
                  id="field-phone"
                  country={phoneCountry}
                  countries={calling}
                  national={form.phone}
                  required={rule("phone").required}
                  invalid={Boolean(errors.phone)}
                  describedBy={described("field-phone", true)}
                  onCountry={(value) => {
                    phoneCountryTouched.current = true;
                    setPhoneCountry(value);
                  }}
                  onNational={(value) => {
                    update("phone", value);
                    setErrors((current) => {
                      if (!current.phone) {
                        return current;
                      }
                      const next = { ...current };
                      delete next.phone;
                      return next;
                    });
                  }}
                  onBlur={blurPhone}
                />
              </FormField>
            </div>
          </div>
        </div>
        <div id="panel-address" role="tabpanel" aria-labelledby="tab-address" hidden={tab !== "address"}>
          <div className="agent-grid">
            <FormField
              id="field-countryCode"
              label="Operating country"
              required={rule("countryCode").required}
              hint={countryFromMainAgent ? "Comes from the main agent." : undefined}
              error={errors.countryCode}
            >
              {countryFromMainAgent ? (
                <input id="field-countryCode" value={inheritedCountry} readOnly aria-readonly="true" />
              ) : (
                <SearchSelect
                  id="field-countryCode"
                  value={form.countryCode}
                  options={countryChoices}
                  placeholder="Select a country"
                  required={rule("countryCode").required}
                  invalid={Boolean(errors.countryCode)}
                  describedBy={errors.countryCode ? "field-countryCode-error" : undefined}
                  onChange={updateCountry}
                />
              )}
            </FormField>
            <div className="branch-copy">
              <Button variant="secondary" onClick={useParentAddress}>
                Copy main-agent address
              </Button>
            </div>
            <FormField
              id="field-addressLine1"
              label="Address line 1"
              required={rule("addressLine1").required}
              error={errors.addressLine1}
            >
              <input
                id="field-addressLine1"
                value={form.addressLine1}
                autoComplete="address-line1"
                onChange={(event) => update("addressLine1", event.target.value)}
              />
            </FormField>
            <FormField id="field-addressLine2" label="Address line 2" optional={rule("addressLine2").optional} error={errors.addressLine2}>
              <input
                id="field-addressLine2"
                value={form.addressLine2}
                autoComplete="address-line2"
                onChange={(event) => update("addressLine2", event.target.value)}
              />
            </FormField>
            <FormField id="field-locality" label="City" required={rule("locality").required} error={errors.locality}>
              <input
                id="field-locality"
                value={form.locality}
                autoComplete="address-level2"
                onChange={(event) => update("locality", event.target.value)}
              />
            </FormField>
            <FormField
              id="field-region"
              label="Region"
              required={regionRule.required}
              optional={regionRule.optional}
              hint={regionRule.required ? "A published outlet rule for this country depends on a region." : undefined}
              error={errors.region}
            >
              {regionRule.required ? (
                <select id="field-region" value={form.region} onChange={(event) => update("region", event.target.value)}>
                  <option value="">Select a region</option>
                  {publishedRegions.map((region) => (
                    <option key={region} value={region}>
                      {region}
                    </option>
                  ))}
                  {form.region && !publishedRegions.includes(form.region) ? <option value={form.region}>{form.region}</option> : null}
                </select>
              ) : (
                <input id="field-region" value={form.region} onChange={(event) => update("region", event.target.value)} />
              )}
            </FormField>
            <FormField
              id="field-postalCode"
              label="Postal code"
              optional
              hint="Not every country uses a postal code."
              error={errors.postalCode}
            >
              <input
                id="field-postalCode"
                value={form.postalCode}
                autoComplete="postal-code"
                onChange={(event) => update("postalCode", event.target.value)}
              />
            </FormField>
          </div>
          <section className="agent-needed">
          <h2>Needed later for activation</h2>
          <p>{laterNote}</p>
          {later.length > 0 ? (
            <ul>
              {later.map((item) => (
                <li key={`${item.kind}-${item.code}`}>
                  {item.kind === "DOCUMENT" ? "Document" : "Registration"} {item.code.replaceAll("_", " ")} ·{" "}
                  {item.requirement === "REQUIRED"
                    ? "Required before activation"
                    : item.requirement === "OPTIONAL"
                      ? "Optional before activation"
                      : "Not applicable"}
                </li>
              ))}
            </ul>
          ) : null}
          </section>
        </div>
        <div className="ui-form-actions branch-create-actions">
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending} aria-busy={pending}>
            Create branch
          </Button>
        </div>
      </form>
    </FormPage>
  );
}
