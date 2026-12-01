"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, EmptyState, InlineAlert, PageHeader } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";

type Purpose = { code: string; label: string; explanationRequired: boolean };

export default function TransferPurposesPage() {
  const session = useSession();
  const [purposes, setPurposes] = useState<Purpose[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function load(): void {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<Purpose[]>("/transfer-purposes", session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPurposes(result.data);
      setLabels(Object.fromEntries(result.data.map((purpose) => [purpose.code, purpose.label])));
    });
  }

  useEffect(() => {
    load();
  }, [session.token]);

  async function rename(code: string): Promise<void> {
    setError("");
    const result = await apiRequest<Purpose>(`/transfer-purposes/${code}`, session.token, {
      method: "PUT",
      body: JSON.stringify({ label: labels[code] ?? "" }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(`Saved the label for ${code}. Transfers that already accepted the previous label keep it.`);
    load();
  }

  return (
    <ListPage
      header={
        <PageHeader
          title="Transfer purposes"
          description="A purpose belongs to the transfer. Every submitted transfer needs one. Other requires a short explanation. The code stays stable. A later label change does not rewrite a transfer that already accepted the earlier label."
        />
      }
    >
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {purposes.length === 0 ? <EmptyState title="No transfer purposes yet" description="Purposes appear here after they are configured for the platform." /> : null}
      {purposes.length > 0 ? (
      <table className="ui-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Customer-facing label</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {purposes.map((purpose) => (
            <tr key={purpose.code}>
              <td>{purpose.code}{purpose.explanationRequired ? " · explanation required" : ""}</td>
              <td>
                <input
                  value={labels[purpose.code] ?? ""}
                  onChange={(event) => setLabels({ ...labels, [purpose.code]: event.target.value })}
                />
              </td>
              <td>
                <Button onClick={() => void rename(purpose.code)}>Save label</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      ) : null}
    </ListPage>
  );
}
