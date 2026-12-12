"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { readMembershipId } from "../../../lib/workspace";
import { Button, InlineAlert } from "../../../ui/components";
import { entryPreview } from "../../../ui/preview-principals";

type Assignment = {
  countryCode: string | null;
  countryName: string | null;
  ceilingPercent: string | null;
  assignedPercent: string | null;
};

const previewAssignment: Assignment = {
  countryCode: "KE",
  countryName: "Kenya",
  ceilingPercent: "25",
  assignedPercent: "10",
};

export function CommissionLimit({ token, subAgentId }: { token: string; subAgentId: string }) {
  const [assignment, setAssignment] = useState<Assignment | null>(entryPreview ? previewAssignment : null);
  const [percent, setPercent] = useState(entryPreview ? "10" : "");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function load(): void {
    if (entryPreview || !token) {
      return;
    }
    void apiRequest<Assignment>(`/sub-agents/${subAgentId}/commission`, token, {
      headers: { "x-membership-id": readMembershipId() },
    }).then((result) => {
      if (!result.ok) {
        setError(assignmentError(result.error));
        return;
      }
      setAssignment(result.data);
      setPercent(result.data.assignedPercent ?? "");
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [token, subAgentId]);

  async function save(): Promise<void> {
    setNotice("");
    setError("");
    if (percent.trim().length === 0) {
      setError("Enter the percent this branch may receive.");
      return;
    }
    if (entryPreview) {
      setAssignment((current) => (current ? { ...current, assignedPercent: percent.trim() } : current));
      setNotice("This preview does not save the commission.");
      return;
    }
    setPending(true);
    const result = await apiRequest<Assignment>(`/sub-agents/${subAgentId}/commission`, token, {
      method: "PUT",
      headers: { "x-membership-id": readMembershipId() },
      body: JSON.stringify({ percent: percent.trim() }),
    });
    setPending(false);
    if (!result.ok) {
      setError(assignmentError(result.error));
      return;
    }
    setAssignment(result.data);
    setPercent(result.data.assignedPercent ?? "");
    setNotice("Saved. This percent is not a payment.");
  }

  async function clear(): Promise<void> {
    setNotice("");
    setError("");
    if (entryPreview) {
      setAssignment((current) => (current ? { ...current, assignedPercent: null } : current));
      setPercent("");
      setNotice("This preview does not clear the commission.");
      return;
    }
    setPending(true);
    const result = await apiRequest<Assignment>(`/sub-agents/${subAgentId}/commission`, token, {
      method: "DELETE",
      headers: { "x-membership-id": readMembershipId() },
    });
    setPending(false);
    if (!result.ok) {
      setError(assignmentError(result.error));
      return;
    }
    setAssignment(result.data);
    setPercent("");
    setNotice("Cleared. New quotes use the published commission plan for this branch.");
  }

  const ceiling = assignment?.ceilingPercent;
  return (
    <div className="ui-form">
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      <p className="hint">
        {assignment?.countryName
          ? ceiling
            ? `${assignment.countryName} allows at most ${ceiling}% of the sending pool.`
            : `${assignment.countryName} has no maximum yet. A platform administrator or platform finance user sets it before this branch can be given a commission.`
          : "This branch has no country, so a commission cannot be saved."}
      </p>
      <label>
        Percent of the sending pool
        <input value={percent} onChange={(event) => setPercent(event.target.value)} inputMode="decimal" disabled={!ceiling} />
      </label>
      <div className="ui-form-actions">
        <Button pending={pending} disabled={pending || !ceiling} onClick={() => void save()}>
          {pending ? "Saving..." : "Save commission"}
        </Button>
        <Button variant="secondary" disabled={pending || !assignment?.assignedPercent} onClick={() => void clear()}>
          Clear
        </Button>
      </div>
    </div>
  );
}

function assignmentError(code: string): string {
  if (code === "above_ceiling") {
    return "That percent is above the maximum for this country.";
  }
  if (code === "no_ceiling") {
    return "A platform administrator or platform finance user has not set a maximum for this country.";
  }
  if (code === "no_country") {
    return "This branch has no country, so a commission cannot be saved.";
  }
  if (code === "not_found") {
    return "This branch is not available to this main-agent administrator.";
  }
  if (code === "not_ready") {
    return "Sub-agent commission limits are not ready because the server has not been updated yet.";
  }
  return "The commission could not be saved. Use a percent from 0 to 100, with up to two decimal places.";
}
