"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, FormField, FormTabs, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";

type Company = {
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  timezone: string;
  defaultCurrencyCode: string;
};

const tabs = [
  { id: "details", label: "Company details" },
  { id: "address", label: "Registered address" },
  { id: "regional", label: "Regional settings" },
] as const;

type TabId = (typeof tabs)[number]["id"];

function emailLooksValid(value: string): boolean {
  const input = document.createElement("input");
  input.type = "email";
  input.value = value;
  return input.checkValidity();
}

const empty: Company = {
  legalName: "",
  tradingName: "",
  registrationNumber: "",
  email: "",
  phone: "",
  addressLine1: "",
  addressLine2: "",
  locality: "",
  region: "",
  postalCode: "",
  countryCode: "",
  timezone: "UTC",
  defaultCurrencyCode: "USD",
};

export default function CompanyPage() {
  const session = useSession();
  const [company, setCompany] = useState<Company | null>(null);
  const [form, setForm] = useState<Company>(empty);
  const [tab, setTab] = useState<TabId>("details");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, setPending] = useState(false);
  const [focusId, setFocusId] = useState("");

  useEffect(() => {
    if (entryPreview || !session.token || !session.principal?.platformRoles.includes("PLATFORM_ADMIN")) {
      return;
    }
    void apiRequest<{ company: Company | null }>("/platform/company", session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCompany(result.data.company);
      if (result.data.company) {
        setForm(result.data.company);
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

  function update(field: keyof Company, value: string): void {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function firstGap(): { id: string; tab: TabId; message: string } | null {
    const email = form.email.trim();
    const gaps: Array<{ id: string; tab: TabId; message: string; invalid: boolean }> = [
      { id: "company-legal-name", tab: "details", message: "Enter the legal name.", invalid: form.legalName.trim().length === 0 },
      { id: "company-email", tab: "details", message: "Enter a valid email.", invalid: email.length === 0 || !emailLooksValid(email) },
      { id: "company-phone", tab: "details", message: "Enter a phone number.", invalid: form.phone.trim().length === 0 },
      { id: "company-address-1", tab: "address", message: "Enter address line 1.", invalid: form.addressLine1.trim().length === 0 },
      { id: "company-locality", tab: "address", message: "Enter the locality.", invalid: form.locality.trim().length === 0 },
      { id: "company-country", tab: "address", message: "Enter a two-letter country code.", invalid: form.countryCode.trim().length !== 2 },
      { id: "company-timezone", tab: "regional", message: "Enter a timezone.", invalid: form.timezone.trim().length === 0 },
      { id: "company-currency", tab: "regional", message: "Enter a three-letter currency code.", invalid: form.defaultCurrencyCode.trim().length !== 3 },
    ];
    return gaps.find((gap) => gap.invalid) ?? null;
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const gap = firstGap();
    if (gap) {
      setSaved("");
      setError(gap.message);
      setTab(gap.tab);
      setFocusId(gap.id);
      return;
    }
    if (entryPreview) {
      setError("This preview does not save the company.");
      return;
    }
    setPending(true);
    setError("");
    setSaved("");
    const result = await apiRequest<Company>("/platform/company", session.token, {
      method: "PUT",
      body: JSON.stringify(form),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCompany(result.data);
    setForm(result.data);
    setSaved("Company profile saved.");
  }

  return (
    <FormPage
      header={
        <PageHeader
          title={company ? "Company" : "Set up your company"}
          description="This saves the platform company profile. It does not create an agent, a user, a credit limit, or a deposit."
        />
      }
    >
      <form className="ui-form" onSubmit={(event) => void save(event)}>
        <FormTabs label="Company profile" tabs={[...tabs]} value={tab} onChange={(id) => setTab(id as TabId)} />
        <div id="panel-details" role="tabpanel" aria-labelledby="tab-details" hidden={tab !== "details"}>
          <FormField id="company-legal-name" label="Legal name">
            <input id="company-legal-name" value={form.legalName} onChange={(event) => update("legalName", event.target.value)} required />
          </FormField>
          <FormField id="company-trading-name" label="Trading name">
            <input id="company-trading-name" value={form.tradingName} onChange={(event) => update("tradingName", event.target.value)} />
          </FormField>
          <FormField id="company-registration" label="Registration number">
            <input id="company-registration" value={form.registrationNumber} onChange={(event) => update("registrationNumber", event.target.value)} />
          </FormField>
          <FormField id="company-email" label="Email">
            <input id="company-email" type="email" value={form.email} onChange={(event) => update("email", event.target.value)} required />
          </FormField>
          <FormField id="company-phone" label="Phone">
            <input id="company-phone" value={form.phone} onChange={(event) => update("phone", event.target.value)} required />
          </FormField>
        </div>
        <div id="panel-address" role="tabpanel" aria-labelledby="tab-address" hidden={tab !== "address"}>
          <FormField id="company-address-1" label="Address line 1">
            <input id="company-address-1" value={form.addressLine1} onChange={(event) => update("addressLine1", event.target.value)} required />
          </FormField>
          <FormField id="company-address-2" label="Address line 2">
            <input id="company-address-2" value={form.addressLine2} onChange={(event) => update("addressLine2", event.target.value)} />
          </FormField>
          <FormField id="company-locality" label="Locality">
            <input id="company-locality" value={form.locality} onChange={(event) => update("locality", event.target.value)} required />
          </FormField>
          <FormField id="company-region" label="Region">
            <input id="company-region" value={form.region} onChange={(event) => update("region", event.target.value)} />
          </FormField>
          <FormField id="company-postal" label="Postal code">
            <input id="company-postal" value={form.postalCode} onChange={(event) => update("postalCode", event.target.value)} />
          </FormField>
          <FormField id="company-country" label="Country">
            <input id="company-country" value={form.countryCode} onChange={(event) => update("countryCode", event.target.value)} required minLength={2} maxLength={2} />
          </FormField>
        </div>
        <div id="panel-regional" role="tabpanel" aria-labelledby="tab-regional" hidden={tab !== "regional"}>
          <FormField id="company-timezone" label="Timezone">
            <input id="company-timezone" value={form.timezone} onChange={(event) => update("timezone", event.target.value)} required />
          </FormField>
          <FormField id="company-currency" label="Default currency">
            <input id="company-currency" value={form.defaultCurrencyCode} onChange={(event) => update("defaultCurrencyCode", event.target.value)} required minLength={3} maxLength={3} />
          </FormField>
        </div>
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {saved ? <InlineAlert tone="success">{saved}</InlineAlert> : null}
        <div className="ui-form-actions">
          <Button type="submit" pending={pending} disabled={pending}>
            {pending ? "Saving..." : "Save company"}
          </Button>
        </div>
      </form>
    </FormPage>
  );
}