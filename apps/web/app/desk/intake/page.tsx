"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DocumentCapture } from "../../intake/document-capture";
import { apiRequest } from "../../lib/api";
import { callingCodeOptions, composeE164, countryOptions } from "../../lib/countries";
import { readCounterTransfer, writeCounterTransfer } from "../../lib/counter-transfer";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";

type IntakeField = { fieldKey: string; label: string; effectiveRequirement: "required" | "optional" | "hidden" };
type StartedIntake = {
  id: string;
  fields: IntakeField[];
  operatorStatus: string;
  captureMode: string;
  deliveryStatus: string | null;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  answers: Record<string, string>;
};
type IntakeRow = {
  id: string;
  captureMode: string;
  operatorStatus: string;
  deliveryStatus: string | null;
  intakeRole: string;
  customerName: string | null;
  customerReference: string | null;
  updatedAt: string;
  remittanceId: string | null;
};

const statusLabels: Record<string, string> = {
  NOT_SENT: "Not sent",
  SENT: "Awaiting customer",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Submitted",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled",
  CORRECTION_REQUESTED: "Correction requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export default function DeskIntakePage() {
  const session = useSession();
  const countries = useMemo(() => countryOptions(), []);
  const callingCodes = useMemo(() => callingCodeOptions(), []);
  const [slot, setSlot] = useState<"sender" | "receiver" | "">("");
  const [role, setRole] = useState<"SENDER" | "RECEIVER">("SENDER");
  const [countryQuery, setCountryQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [country, setCountry] = useState("");
  const [regions, setRegions] = useState<string[]>([]);
  const [region, setRegion] = useState("");
  const [method, setMethod] = useState<"" | "device" | "whatsapp">("");
  const [callingCode, setCallingCode] = useState("1");
  const [nationalNumber, setNationalNumber] = useState("");
  const [consent, setConsent] = useState(false);
  const [active, setActive] = useState<StartedIntake | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [error, setError] = useState("");
  const [delivery, setDelivery] = useState("");
  const fromTransfer = slot === "sender" || slot === "receiver";
  const intakeRole: "SENDER" | "RECEIVER" = fromTransfer ? (slot === "sender" ? "SENDER" : "RECEIVER") : role;

  function headers(): Record<string, string> {
    return { "x-membership-id": readMembershipId() };
  }

  function loadQueue(): void {
    if (!session.token) {
      return;
    }
    void apiRequest<IntakeRow[]>("/customer-intakes", session.token, { headers: headers() }).then((result) => {
      if (result.ok) {
        setRows(result.data);
      }
    });
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("slot");
    if (requested === "sender" || requested === "receiver") {
      setSlot(requested);
      const stored = readCounterTransfer();
      writeCounterTransfer({ ...stored, pendingSlot: requested });
    } else if (params.get("role") === "RECEIVER") {
      setRole("RECEIVER");
    }
    loadQueue();
  }, [session.token]);

  useEffect(() => {
    if (!session.token || !country) {
      setRegions([]);
      return;
    }
    const params = new URLSearchParams({ country, role: intakeRole });
    void apiRequest<{ regions: string[] }>(`/customer-form-regions?${params.toString()}`, session.token, {
      headers: headers(),
    }).then((result) => {
      setRegions(result.ok ? result.data.regions : []);
    });
  }, [session.token, country, intakeRole]);

  const visibleCountries = countries.filter((option) =>
    option.name.toLowerCase().includes(countryQuery.trim().toLowerCase()),
  );

  async function start(): Promise<void> {
    setError("");
    setDelivery("");
    if (!country) {
      setError("Choose the country of residence.");
      return;
    }
    const phone = method === "whatsapp" ? composeE164(callingCode, nationalNumber) : null;
    if (method === "whatsapp" && !phone) {
      setError("Enter a WhatsApp number for the selected calling code.");
      return;
    }
    if (method === "whatsapp" && !consent) {
      setError("Consent is required before a WhatsApp link can be sent.");
      return;
    }
    const stored = readCounterTransfer();
    const created = await apiRequest<StartedIntake>("/customer-intakes", session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        residenceCountry: country,
        residenceRegion: region || null,
        intakeRole,
        capture: method,
        whatsappE164: phone ?? undefined,
        consent: method === "whatsapp" ? consent : undefined,
        ...(stored.pendingSlot && stored.pendingIntakeId ? {} : {}),
      }),
    });
    if (!created.ok) {
      setError(created.error === "no_approved_form" ? "No approved form matches this residence." : created.error);
      return;
    }
    if (fromTransfer) {
      writeCounterTransfer({ ...readCounterTransfer(), pendingSlot: slot, pendingIntakeId: created.data.id });
    }
    if (method === "whatsapp") {
      const sent = await apiRequest<{ deliveryStatus: string; operatorStatus: string }>(
        `/customer-intakes/${created.data.id}/whatsapp-link`,
        session.token,
        { method: "POST", headers: headers() },
      );
      if (!sent.ok) {
        setError(sent.error);
        loadQueue();
        return;
      }
      setDelivery(
        sent.data.deliveryStatus === "SENT"
          ? "WhatsApp accepted the link."
          : `WhatsApp delivery is ${sent.data.deliveryStatus}.`,
      );
      loadQueue();
      return;
    }
    setActive(created.data);
    setAnswers(created.data.answers ?? {});
    loadQueue();
  }

  async function submitIntake(): Promise<void> {
    if (!active) {
      return;
    }
    setError("");
    const saved = await apiRequest(`/customer-intakes/${active.id}`, session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        firstName: answers.first_name ?? null,
        middleName: answers.middle_name ?? null,
        lastName: answers.last_name ?? null,
        mobile: answers.mobile ?? null,
        answers,
      }),
    });
    if (!saved.ok) {
      setError(saved.error);
      return;
    }
    const submitted = await apiRequest(`/customer-intakes/${active.id}/submission`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        firstName: answers.first_name ?? null,
        middleName: answers.middle_name ?? null,
        lastName: answers.last_name ?? null,
        mobile: answers.mobile ?? null,
        answers,
        confirmNames: true,
      }),
    });
    if (!submitted.ok) {
      setError(submitted.error);
      return;
    }
    setActive(null);
    loadQueue();
  }

  const title = fromTransfer ? (slot === "sender" ? "Register sender" : "Register receiver") : "Start customer intake";

  return (
    <section>
      <p className="eyebrow">Desk</p>
      <h1>{title}</h1>
      {fromTransfer ? <p><Link href="/desk/transfers/new">Back to transfer</Link></p> : null}
      <p>Residence is where the customer lives. It does not choose the document's issuing country.</p>
      {!fromTransfer ? (
        <fieldset>
          <legend>Customer role</legend>
          <label className="inline">
            <input type="radio" name="role" checked={role === "SENDER"} onChange={() => setRole("SENDER")} />
            Sender
          </label>
          <label className="inline">
            <input type="radio" name="role" checked={role === "RECEIVER"} onChange={() => setRole("RECEIVER")} />
            Receiver
          </label>
        </fieldset>
      ) : null}
      <label>
        Country of residence
        <input
          value={countryQuery}
          onChange={(event) => {
            setCountryQuery(event.target.value);
            setHighlight(0);
          }}
          placeholder="Search countries"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="residence-countries"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setHighlight((value) => Math.min(value + 1, Math.max(visibleCountries.length - 1, 0)));
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setHighlight((value) => Math.max(value - 1, 0));
            }
            if (event.key === "Enter") {
              const option = visibleCountries[highlight];
              if (!option) {
                return;
              }
              event.preventDefault();
              setCountry(option.code);
              setCountryQuery(option.name);
              setRegion("");
            }
          }}
        />
      </label>
      <ul className="option-list" role="listbox" id="residence-countries" aria-label="Countries">
        {visibleCountries.map((option, index) => (
          <li key={option.code}>
            <button
              type="button"
              role="option"
              aria-selected={country === option.code}
              data-active={index === highlight ? "true" : "false"}
              onClick={() => {
                setCountry(option.code);
                setCountryQuery(option.name);
                setRegion("");
              }}
            >
              {option.name}
            </button>
          </li>
        ))}
      </ul>
      {regions.length > 0 ? (
        <label>
          State or region
          <select value={region} onChange={(event) => setRegion(event.target.value)}>
            <option value="">Country-wide form</option>
            {regions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="choice-row">
        <button type="button" className="secondary" aria-pressed={method === "device"} onClick={() => setMethod("device")}>
          Capture on this device
        </button>
        <button type="button" className="secondary" aria-pressed={method === "whatsapp"} onClick={() => setMethod("whatsapp")}>
          Send a WhatsApp link
        </button>
      </div>
      {method === "device" ? (
        <div>
          {active ? null : (
            <button type="button" onClick={() => void start()}>
              Start capture
            </button>
          )}
          {active ? (
            <>
              <DocumentCapture
                operatorToken={session.token}
                membershipId={readMembershipId()}
                intakeId={active.id}
                onReview={(review) => {
                  setAnswers((current) => {
                    const next = { ...current };
                    for (const suggestion of review.suggestions) {
                      if (suggestion.value && !next[suggestion.fieldKey]) {
                        next[suggestion.fieldKey] = suggestion.value;
                      }
                    }
                    return next;
                  });
                }}
              />
              {active.fields
                .filter((field) => field.effectiveRequirement !== "hidden")
                .map((field) => (
                  <label key={field.fieldKey}>
                    {field.label}
                    <input
                      value={answers[field.fieldKey] ?? ""}
                      onChange={(event) => setAnswers({ ...answers, [field.fieldKey]: event.target.value })}
                      required={field.effectiveRequirement === "required"}
                    />
                  </label>
                ))}
              <button type="button" onClick={() => void submitIntake()}>
                Submit intake
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {method === "whatsapp" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <label>
            Calling code
            <select value={callingCode} onChange={(event) => setCallingCode(event.target.value)}>
              {callingCodes.map((option) => (
                <option key={option.code} value={option.callingCode}>
                  {option.name} +{option.callingCode}
                </option>
              ))}
            </select>
          </label>
          <label>
            WhatsApp number
            <input value={nationalNumber} onChange={(event) => setNationalNumber(event.target.value)} inputMode="tel" />
          </label>
          <label className="inline">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            The customer agreed to receive a WhatsApp message
          </label>
          <button type="submit">Send a WhatsApp link</button>
        </form>
      ) : null}
      {delivery ? <p>{delivery}</p> : null}
      {error ? <p className="error">{error}</p> : null}

      <h2>My intakes</h2>
      {rows.length === 0 ? <p>No intakes started yet.</p> : (
        <ul className="plain">
          {rows.map((row) => (
            <li key={row.id} className="queue-row">
              <span>Customer</span>
              <span>{row.customerName ?? row.customerReference ?? "—"}</span>
              <span>Role</span>
              <span>{row.intakeRole === "SENDER" ? "Sender" : "Receiver"}</span>
              <span>Status</span>
              <span>{statusLabels[row.operatorStatus] ?? row.operatorStatus}</span>
              <span>Method</span>
              <span>{row.captureMode === "WHATSAPP" ? "WhatsApp" : "This device"}</span>
              <span>Updated</span>
              <span>{new Date(row.updatedAt).toLocaleString()}</span>
              <span>Next action</span>
              <span>
              {row.operatorStatus === "SUBMITTED" || row.operatorStatus === "CORRECTION_REQUESTED" ? (
                <Link href={`/desk/intake/${row.id}`}>Review</Link>
              ) : row.captureMode === "WHATSAPP" && row.operatorStatus !== "APPROVED" ? (
                <p>Awaiting customer</p>
              ) : row.remittanceId ? (
                <Link href="/desk/transfers/new">Back to transfer</Link>
              ) : (
                "—"
              )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
