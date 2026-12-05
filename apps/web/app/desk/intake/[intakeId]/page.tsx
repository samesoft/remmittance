"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { readCounterTransfer, writeCounterTransfer } from "../../../lib/counter-transfer";
import { useSession } from "../../../lib/session";
import { readMembershipId } from "../../../lib/workspace";

type Difference = {
  fieldKey: string;
  confirmed: string | null;
  suggested: string | null;
  confidence: string | null;
  differs: boolean;
  uncertain: boolean;
};

type Match = {
  customerId: string;
  customerReference: string;
  matchedOn: string;
};

type Decision = {
  intakeId: string;
  operatorStatus: string;
  intakeRole: string;
  residenceCountry: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  answers: Record<string, string>;
  differences: Difference[];
  possibleMatches: Match[];
  customerReference: string | null;
};

export default function IntakeDecisionPage() {
  const params = useParams<{ intakeId: string }>();
  const intakeId = params.intakeId;
  const session = useSession();
  const router = useRouter();
  const [fromTransfer, setFromTransfer] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function headers(): Record<string, string> {
    return { "x-membership-id": readMembershipId() };
  }

  useEffect(() => {
    setFromTransfer(readCounterTransfer().pendingIntakeId === intakeId);
    if (!session.token) {
      return;
    }
    void apiRequest<Decision>(`/customer-intakes/${intakeId}/decision`, session.token, { headers: headers() }).then((result) => {
      if (result.ok) {
        setDecision(result.data);
        setError("");
      } else {
        setError(result.error);
      }
    });
  }, [session.token, intakeId]);

  async function approve(resolution?: { resolution: "same_person" | "different_person"; customerId?: string }): Promise<void> {
    setError("");
    const result = await apiRequest<{ customerId: string; customerReference: string }>(
      `/customer-intakes/${intakeId}/approval`,
      session.token,
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(resolution ?? {}),
      },
    );
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const stored = readCounterTransfer();
    if (stored.pendingIntakeId === intakeId && stored.pendingSlot && decision) {
      writeCounterTransfer({
        ...stored,
        [stored.pendingSlot]: {
          customerId: result.data.customerId,
          givenName: decision.firstName ?? "",
          familyName: decision.lastName ?? "",
          mobile: decision.answers.mobile ?? null,
          awaiting: false,
        },
        pendingSlot: null,
        pendingIntakeId: "",
      });
      router.push("/desk/transfers/new");
      return;
    }
    setNotice(`Approved. Customer reference ${result.data.customerReference}.`);
  }

  async function correct(): Promise<void> {
    setError("");
    const result = await apiRequest(`/customer-intakes/${intakeId}/correction`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ reason }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Correction requested. A new invitation was issued for this intake.");
  }

  async function reject(): Promise<void> {
    setError("");
    const result = await apiRequest(`/customer-intakes/${intakeId}/rejection`, session.token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ reason }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice("Rejected.");
  }

  return (
    <main>
      <p className="eyebrow">Desk</p>
      <h1>Review intake</h1>
      {fromTransfer ? <p><Link href="/desk/transfers/new">Back to transfer</Link></p> : null}
      {decision ? (
        <>
          <p>{decision.residenceCountry} · {decision.intakeRole} · {decision.operatorStatus}</p>
          <p>{[decision.firstName, decision.middleName, decision.lastName].filter(Boolean).join(" ")}</p>
          {decision.customerReference ? <p>Customer reference {decision.customerReference}</p> : null}
          <ul>
            {Object.entries(decision.answers).map(([key, value]) => (
              <li key={key}>{key}: {value}</li>
            ))}
          </ul>
          <h2>Extracted values</h2>
          <ul>
            {decision.differences.filter((field) => field.differs || field.uncertain).map((field) => (
              <li key={field.fieldKey}>
                {field.fieldKey}: confirmed {field.confirmed ?? "empty"}
                {field.suggested ? `, extracted ${field.suggested}` : ""}
                {field.uncertain ? ", needs review" : ""}
                {field.differs ? ", different from the extracted value" : ""}
              </li>
            ))}
          </ul>
          {!decision.residenceCountry ? <p className="error">Country is required before this customer can be saved.</p> : null}
          {decision.possibleMatches.length > 0 ? (
            <>
              <h2>Possible existing customer</h2>
              <ul>
                {decision.possibleMatches.map((match) => (
                  <li key={match.customerId}>
                    {match.customerReference} matched on {match.matchedOn}
                    <button type="button" onClick={() => void approve({ resolution: "same_person", customerId: match.customerId })}>
                      Use this customer
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" disabled={!decision.residenceCountry} onClick={() => void approve({ resolution: "different_person" })}>Create a separate customer</button>
            </>
          ) : (
            <button type="button" disabled={!decision.residenceCountry} onClick={() => void approve()}>Approve</button>
          )}
          <label>
            Reason
            <input value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="actions">
            <button type="button" onClick={() => void correct()}>Request correction</button>
            <button type="button" onClick={() => void reject()}>Reject</button>
          </div>
          <p>Document images are available to staff with document-read permission.</p>
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
    </main>
  );
}
