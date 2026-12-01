"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../../lib/api";
import {
  emptyCounterTransfer,
  readCounterTransfer,
  writeCounterTransfer,
  type CounterParty,
  type CounterTransfer,
} from "../../../lib/counter-transfer";
import { formatMinorUnits, toMinorUnits } from "../../../lib/money";
import { useSessionToken } from "../../../lib/use-session-token";
import { readMembershipId } from "../../../lib/workspace";

type Lookup = {
  customer: { customerId: string; givenName: string; familyName: string; mobile: string | null };
  receivers: Lookup["customer"][];
};

type Purpose = { code: string; label: string; explanationRequired: boolean };
type Workplace = { currencyCode: string | null; currencyExponent: number | null };

function partyName(party: CounterParty): string {
  return `${party.givenName} ${party.familyName}`.trim();
}

function maskMobile(value: string | null): string {
  if (!value) {
    return "";
  }
  const digits = value.replace(/\D/g, "");
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : "";
}

export default function NewTransferPage() {
  const token = useSessionToken();
  const [step, setStep] = useState<"people" | "details" | "review">("people");
  const [draft, setDraft] = useState<CounterTransfer>(emptyCounterTransfer());
  const [senderQuery, setSenderQuery] = useState("");
  const [receiverQuery, setReceiverQuery] = useState("");
  const [purposes, setPurposes] = useState<Purpose[]>([]);
  const [currencyCode, setCurrencyCode] = useState<string | null>(null);
  const [exponent, setExponent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [amountError, setAmountError] = useState("");

  function headers(): Record<string, string> {
    return { "x-membership-id": readMembershipId() };
  }

  function remember(next: CounterTransfer): void {
    setDraft(next);
    writeCounterTransfer(next);
  }

  useEffect(() => {
    const stored = readCounterTransfer();
    setDraft(stored);
    if (!token) {
      return;
    }
    void apiRequest<Purpose[]>("/transfer-purposes", token).then((result) => {
      if (result.ok) {
        setPurposes(result.data);
      }
    });
    const membershipId = readMembershipId();
    if (!membershipId) {
      return;
    }
    void apiRequest<Workplace>("/me/workplace", token, { headers: { "x-membership-id": membershipId } }).then((result) => {
      if (result.ok) {
        setCurrencyCode(result.data.currencyCode);
        setExponent(result.data.currencyExponent);
      }
    });
    if (!stored.pendingIntakeId || !stored.pendingSlot) {
      return;
    }
    void apiRequest<{ operatorStatus: string; firstName: string | null; lastName: string | null; mobile: string | null; customerId: string | null; captureMode: string }>(
      `/customer-intakes/${stored.pendingIntakeId}`,
      token,
      { headers: headers() },
    ).then((result) => {
      if (!result.ok) {
        return;
      }
      const waiting = result.data.captureMode === "WHATSAPP" && result.data.operatorStatus !== "APPROVED";
      if (!result.data.customerId) {
        remember({
          ...stored,
          [stored.pendingSlot ?? "sender"]: waiting
            ? {
                customerId: "",
                givenName: result.data.firstName ?? "Awaiting customer",
                familyName: result.data.lastName ?? "",
                mobile: result.data.mobile,
                awaiting: true,
              }
            : stored[stored.pendingSlot ?? "sender"],
        });
        return;
      }
      const party: CounterParty = {
        customerId: result.data.customerId,
        givenName: result.data.firstName ?? "",
        familyName: result.data.lastName ?? "",
        mobile: result.data.mobile,
        awaiting: false,
      };
      remember({ ...stored, [stored.pendingSlot ?? "sender"]: party, pendingSlot: null, pendingIntakeId: "" });
    });
  }, [token]);

  async function find(slot: "sender" | "receiver", mobile: string): Promise<void> {
    setError("");
    const membershipId = readMembershipId();
    const params = new URLSearchParams({ e164: mobile.trim() });
    if (membershipId) {
      params.set("membershipId", membershipId);
    }
    const result = await apiRequest<Lookup>(`/served-customers?${params.toString()}`, token);
    if (!result.ok) {
      setError(result.status === 404 ? "No customer you can serve was found for that mobile. Register them instead." : result.error);
      return;
    }
    const party: CounterParty = { ...result.data.customer, awaiting: false };
    if (slot === "receiver" && draft.sender?.customerId === party.customerId) {
      setError("The receiver is a different person from the sender.");
      return;
    }
    remember({ ...draft, [slot]: party });
  }

  function register(slot: "sender" | "receiver"): void {
    remember({ ...draft, pendingSlot: slot, pendingIntakeId: "" });
  }

  const selectedPurpose = purposes.find((purpose) => purpose.code === draft.purposeCode);
  const minor = exponent === null ? null : toMinorUnits(draft.amount, exponent);
  const amountLabel =
    minor && currencyCode && exponent !== null ? formatMinorUnits(minor, exponent, currencyCode) : draft.amount;

  function review(event: FormEvent): void {
    event.preventDefault();
    setAmountError("");
    if (exponent === null || !currencyCode) {
      setAmountError("The configured currency is not available for this workspace.");
      return;
    }
    if (!minor) {
      setAmountError("Enter the send amount in the currency's decimal places.");
      return;
    }
    if (selectedPurpose?.explanationRequired && draft.explanation.trim().length === 0) {
      setError("Other needs an explanation.");
      return;
    }
    setStep("review");
  }

  return (
    <section className="counter">
      <div>
        <h1>New transfer</h1>
        <p className="hint">People, then the transfer, then review. Submission happens only after review.</p>
        {step !== "review" ? (
          <>
            <h2>People</h2>
            <PartySlot
              title="Sender"
              party={draft.sender}
              query={senderQuery}
              onQuery={setSenderQuery}
              onFind={(event) => {
                event.preventDefault();
                void find("sender", senderQuery);
              }}
              onClear={() => remember({ ...draft, sender: null })}
              registerHref="/desk/intake?slot=sender"
              onRegister={() => register("sender")}
            />
            <PartySlot
              title="Receiver"
              party={draft.receiver}
              query={receiverQuery}
              onQuery={setReceiverQuery}
              onFind={(event) => {
                event.preventDefault();
                void find("receiver", receiverQuery);
              }}
              onClear={() => remember({ ...draft, receiver: null })}
              registerHref="/desk/intake?slot=receiver"
              onRegister={() => register("receiver")}
            />
            <h2>Transfer details</h2>
            <form onSubmit={review}>
              <label>
                Send amount
                <input
                  value={draft.amount}
                  onChange={(event) => remember({ ...draft, amount: event.target.value })}
                  inputMode="decimal"
                  required
                />
              </label>
              <p className="hint">
                {currencyCode ? `Currency ${currencyCode}` : "The configured currency is not available for this workspace."}
              </p>
              <label>
                Purpose of transfer
                <select
                  value={draft.purposeCode}
                  onChange={(event) => remember({ ...draft, purposeCode: event.target.value, explanation: "" })}
                  required
                >
                  <option value="">Choose a purpose</option>
                  {purposes.map((purpose) => (
                    <option key={purpose.code} value={purpose.code}>
                      {purpose.label}
                    </option>
                  ))}
                </select>
              </label>
              {selectedPurpose?.explanationRequired ? (
                <label>
                  Explanation
                  <textarea
                    value={draft.explanation}
                    onChange={(event) => remember({ ...draft, explanation: event.target.value })}
                    required
                  />
                </label>
              ) : null}
              {amountError ? <p className="error">{amountError}</p> : null}
              {error ? <p className="error">{error}</p> : null}
              <Summary amount={draft.amount && currencyCode && minor ? amountLabel : "—"} className="summary summary-mobile" />
              <div className="actions">
                <button type="submit" disabled={!draft.sender || !draft.receiver || draft.sender.awaiting || draft.receiver.awaiting}>
                  Review transfer
                </button>
                <button type="button" className="secondary" disabled>
                  Save draft
                </button>
              </div>
              <p className="hint">No fee schedule is available, so this transfer cannot be priced or saved as a draft.</p>
            </form>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <h2>Review</h2>
            <p>
              {draft.sender ? partyName(draft.sender) : "Sender"} to {draft.receiver ? partyName(draft.receiver) : "Receiver"}
            </p>
            <p>Purpose: {selectedPurpose?.label ?? "Not chosen"}</p>
            {selectedPurpose?.explanationRequired ? <p>{draft.explanation}</p> : null}
            <p className="error">No fee schedule is available. Submission stays closed until a fee can be calculated.</p>
            <Summary amount={draft.amount && currencyCode && minor ? amountLabel : "—"} className="summary summary-mobile" />
            <div className="actions">
              <button type="button" disabled>
                Submit transfer
              </button>
              <button type="button" className="secondary" onClick={() => setStep("details")}>
                Back
              </button>
            </div>
          </form>
        )}
      </div>
      <Summary amount={draft.amount && currencyCode && minor ? amountLabel : "—"} className="summary" />
    </section>
  );
}

function Summary({ amount, className }: { amount: string; className: string }) {
  return (
    <aside className={className}>
      <h2>Summary</h2>
      <dl>
        <dt>Send amount</dt>
        <dd>{amount}</dd>
        <dt>Fee</dt>
        <dd>No fee schedule</dd>
        <dt>Total to collect</dt>
        <dd>Cannot be calculated</dd>
      </dl>
    </aside>
  );
}

function PartySlot(props: {
  title: string;
  party: CounterParty | null;
  query: string;
  onQuery: (value: string) => void;
  onFind: (event: FormEvent) => void;
  onClear: () => void;
  registerHref: string;
  onRegister: () => void;
}) {
  if (props.party?.awaiting) {
    return (
      <section className="party">
        <h3>{props.title}</h3>
        <p>Awaiting customer</p>
        <button type="button" className="secondary" onClick={props.onClear}>
          Change
        </button>
      </section>
    );
  }
  if (props.party) {
    const masked = maskMobile(props.party.mobile);
    return (
      <section className="party">
        <h3>{props.title}</h3>
        <p>
          {partyName(props.party)}
          {masked ? ` · ${masked}` : ""}
        </p>
        <button type="button" className="secondary" onClick={props.onClear}>
          Change
        </button>
      </section>
    );
  }
  return (
    <form onSubmit={props.onFind}>
      <h3>{props.title}</h3>
      <label>
        Mobile
        <input value={props.query} onChange={(event) => props.onQuery(event.target.value)} placeholder="+15551230001" inputMode="tel" />
      </label>
      <div className="choice-row">
        <button type="submit" className="secondary">Find existing</button>
        <Link href={props.registerHref} onClick={props.onRegister}>
          Register new
        </Link>
      </div>
    </form>
  );
}
