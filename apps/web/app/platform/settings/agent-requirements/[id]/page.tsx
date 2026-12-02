"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest } from "../../../../lib/api";
import { useSession } from "../../../../lib/session";
import { Button, InlineAlert, PageHeader, StatusBadge } from "../../../../ui/components";
import { DetailPage } from "../../../../ui/patterns";
import { statusTone } from "../../../../ui/status";

type Requirement = {
  id: string;
  title: string;
  status: string;
  noDocumentsRequired: boolean;
  preview: {
    outcome: string;
    noDocumentsRequired: boolean;
    items: Array<{ kind: string; code: string; requirement: string }>;
  };
};

export default function AgentRequirementDetailPage() {
  const params = useParams<{ id: string }>();
  const session = useSession();
  const [rule, setRule] = useState<Requirement | null>(null);
  const [error, setError] = useState("");
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  function load(): void {
    if (!session.token || !admin) {
      return;
    }
    void apiRequest<Requirement>(`/agent-requirements/${params.id}`, session.token).then((result) => {
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setRule(result.data);
      setError("");
    });
  }

  useEffect(() => {
    load();
  }, [session.token, admin, params.id]);

  async function publish(): Promise<void> {
    setError("");
    const result = await apiRequest<Requirement>(`/agent-requirements/${params.id}/publication`, session.token, {
      method: "POST",
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRule(result.data);
  }

  return (
    <DetailPage
      className="ui-settings"
      header={
        <PageHeader
          title={rule ? rule.title : "Agent requirement"}
          breadcrumb={
            <ol>
              <li>
                <Link href="/platform/settings/agent-requirements">Agent requirements</Link>
              </li>
              <li aria-current="page">{rule ? rule.title : "Requirement"}</li>
            </ol>
          }
          action={rule ? <StatusBadge tone={statusTone(rule.status)}>{rule.status}</StatusBadge> : undefined}
        />
      }
    >
      {rule ? (
        <div>
          <p>{rule.preview.outcome === "ready" ? "Preview of this draft or published version" : "Configuration needed"}</p>
          {rule.preview.noDocumentsRequired ? <p>No documents required</p> : null}
          <ul>
            {rule.preview.items.map((item) => (
              <li key={`${item.kind}-${item.code}`}>
                {item.kind} · {item.code} · {item.requirement}
              </li>
            ))}
          </ul>
          {rule.status === "DRAFT" ? (
            <Button onClick={() => void publish()}>Publish</Button>
          ) : null}
        </div>
      ) : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
    </DetailPage>
  );
}
