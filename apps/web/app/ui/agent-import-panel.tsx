"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiBaseUrl } from "../lib/api";
import { useSession } from "../lib/session";
import { readMembershipId, subscribeMembership } from "../lib/workspace";
import { entryPreview } from "./preview-principals";
import { Button, DataTable, InlineAlert, StatusBadge } from "./components";

type ImportRow = {
  excelRow: number;
  sheet: string;
  code: string;
  businessName: string;
  status: "ready" | "warning" | "blocked" | "skipped" | "imported";
  issues: string[];
  agentId?: string;
};

type Preview = {
  batchId: string;
  destinationName: string;
  totals: { ready: number; warning: number; blocked: number; skipped: number };
  rows: ImportRow[];
};

type Result = {
  batchId: string;
  destinationName: string;
  imported: number;
  blocked: number;
  rows: ImportRow[];
};

const maxBytes = 2 * 1024 * 1024;

export function AgentImportPanel({
  kind,
  onImported,
  compact = false,
  titleId,
  onReview,
  destination,
  beforeFile,
}: {
  kind: "main-agent" | "sub-agent";
  onImported: () => void;
  compact?: boolean;
  titleId?: string;
  onReview?: (reviewing: boolean) => void;
  destination?: string;
  beforeFile?: ReactNode;
}) {
  const session = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"danger" | "success">("danger");
  const [pending, setPending] = useState(false);
  const previewScope = useRef("");
  const abortRef = useRef<AbortController | null>(null);

  const readyCount = preview ? preview.totals.ready + preview.totals.warning : 0;
  const base = kind === "main-agent" ? "/platform/agent-imports" : "/agent/sub-agent-imports";

  useEffect(() => {
    onReview?.(preview !== null || result !== null);
  }, [onReview, preview, result]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (kind !== "sub-agent") {
      return;
    }
    const scope = { current: null as string | null };
    const invalidate = () => {
      const next = readMembershipId();
      if (scope.current === null) {
        scope.current = next;
        return;
      }
      if (scope.current === next) {
        return;
      }
      scope.current = next;
      previewScope.current = "";
      abortRef.current?.abort();
      setFile(null);
      setPreview(null);
      setResult(null);
      setMessage("");
      setPending(false);
      setFileKey((key) => key + 1);
    };
    invalidate();
    return subscribeMembership(invalidate);
  }, [kind]);

  function headers(): Record<string, string> {
    const values: Record<string, string> = { authorization: `Bearer ${session.token}` };
    if (kind === "sub-agent") {
      values["x-membership-id"] = readMembershipId();
    }
    return values;
  }

  function workspaceMoved(scope: string): boolean {
    return kind === "sub-agent" && readMembershipId() !== scope;
  }

  function discardMovedWorkspace(): void {
    setPreview(null);
    setResult(null);
    setTone("danger");
    setMessage("The workspace changed. Validate the workbook again.");
    setPending(false);
  }

  async function validate(): Promise<void> {
    if (entryPreview) {
      setTone("danger");
      setMessage("This preview does not import agents.");
      return;
    }
    if (!file) {
      setTone("danger");
      setMessage("Choose an .xlsx template first.");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".xlsx") || file.name.toLowerCase().includes(".xlsm")) {
      setTone("danger");
      setMessage("Upload a .xlsx file. Macro-enabled workbooks are not accepted.");
      return;
    }
    if (file.size > maxBytes) {
      setTone("danger");
      setMessage("This workbook is larger than 2 MB.");
      return;
    }
    const scope = kind === "sub-agent" ? readMembershipId() : "";
    const requestHeaders = headers();
    if (kind === "sub-agent" && (requestHeaders["x-membership-id"] ?? "") !== scope) {
      discardMovedWorkspace();
      return;
    }
    setPending(true);
    setMessage("");
    setResult(null);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    const bodyBytes = await file.arrayBuffer();
    if (controller.signal.aborted) {
      return;
    }
    if (workspaceMoved(scope)) {
      discardMovedWorkspace();
      return;
    }
    try {
      const response = await fetch(`${apiBaseUrl()}${base}`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          ...requestHeaders,
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "x-file-name": file.name,
        },
        body: bodyBytes,
      });
      const body = await readJson(response);
      if (controller.signal.aborted) {
        return;
      }
      if (workspaceMoved(scope)) {
        discardMovedWorkspace();
        return;
      }
      setPending(false);
      if (!response.ok || !isPreview(body)) {
        setPreview(null);
        setTone("danger");
        setMessage(response.status === 413 ? "This workbook is larger than 2 MB." : response.status === 403 ? "You cannot import into this workspace." : errorText(body));
        return;
      }
      previewScope.current = scope;
      setPreview(body);
    } catch {
      if (controller.signal.aborted) {
        return;
      }
      setPending(false);
      setPreview(null);
      setTone("danger");
      setMessage("The workbook could not be imported.");
    }
  }

  async function confirm(): Promise<void> {
    if (!preview || readyCount === 0) {
      return;
    }
    const scope = kind === "sub-agent" ? previewScope.current : "";
    const requestHeaders = headers();
    if (workspaceMoved(scope) || (kind === "sub-agent" && (requestHeaders["x-membership-id"] ?? "") !== scope)) {
      discardMovedWorkspace();
      return;
    }
    setPending(true);
    setMessage("");
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    try {
      const response = await fetch(`${apiBaseUrl()}${base}/${preview.batchId}/commit`, {
        method: "POST",
        signal: controller.signal,
        headers: requestHeaders,
      });
      const body = await readJson(response);
      if (controller.signal.aborted) {
        return;
      }
      if (workspaceMoved(scope)) {
        discardMovedWorkspace();
        return;
      }
      setPending(false);
      if (!response.ok || !isResult(body)) {
        setTone("danger");
        setMessage(errorText(body));
        return;
      }
      setResult(body);
      setTone("success");
      setMessage(`Imported ${body.imported} drafts into ${body.destinationName}.`);
      onImported();
    } catch {
      if (controller.signal.aborted) {
        return;
      }
      setPending(false);
      setTone("danger");
      setMessage("The workbook could not be imported.");
    }
  }

  async function downloadReport(batchId: string): Promise<void> {
    const response = await fetch(`${apiBaseUrl()}${base}/${batchId}/error-report`, { headers: headers() });
    if (!response.ok) {
      setTone("danger");
      setMessage("The row-error report is no longer available.");
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "agent-import-row-errors.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  }

  const open = preview !== null || result !== null;
  return (
    <section className={compact ? `ui-import ui-import-compact${open ? " is-open" : ""}` : "ui-import"} aria-label="Excel import">
      {compact ? null : <h2 id={titleId}>Import from Excel</h2>}
      {compact ? null : <p>Upload the template, review the rows, then confirm. Validation does not create agents.</p>}
      {!preview && !result && destination ? <p>Destination: {destination}</p> : null}
      {beforeFile}
      <label htmlFor={`${kind}-import-file`}>
        Workbook
        <input
          key={fileKey}
          id={`${kind}-import-file`}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setPreview(null);
            setResult(null);
            setMessage("");
          }}
        />
      </label>
      <Button onClick={() => void validate()} disabled={pending}>
        {pending && !preview ? "Validating..." : "Upload and validate"}
      </Button>
      {message ? <InlineAlert tone={tone}>{message}</InlineAlert> : null}
      {preview ? (
        <div>
          <p>Destination: {preview.destinationName}</p>
          <p>
            Ready {preview.totals.ready}. Ready with onboarding warnings {preview.totals.warning}. Blocked {preview.totals.blocked}. Skipped {preview.totals.skipped}.
          </p>
          <PreviewTable rows={preview.rows} kind={kind} />
          <Button onClick={() => void confirm()} disabled={pending || readyCount === 0 || result !== null}>
            {`Import ${readyCount} ready rows as drafts`}
          </Button>
        </div>
      ) : null}
      {result ? (
        <div>
          <p>
            Imported {result.imported}. Blocked {result.blocked}.
          </p>
          <Button variant="secondary" onClick={() => void downloadReport(result.batchId)}>
            Download row-error report
          </Button>
          <PreviewTable rows={result.rows} kind={kind} />
        </div>
      ) : null}
    </section>
  );
}

function PreviewTable({ rows, kind }: { rows: ImportRow[]; kind: "main-agent" | "sub-agent" }) {
  if (rows.length === 0) {
    return <p>No rows to review.</p>;
  }
  return (
    <DataTable
      caption="Import preview"
      columns={[
        { key: "row", header: "Excel row" },
        { key: "code", header: "Code" },
        { key: "name", header: "Business name" },
        { key: "status", header: "Status" },
        { key: "issues", header: "Issues" },
      ]}
      rows={rows.map((row) => ({
        id: `${row.sheet}-${row.excelRow}-${row.code}`,
        cells: {
          row: String(row.excelRow),
          code: row.code || "—",
          name: row.businessName || "—",
          status: <StatusBadge tone={statusTone(row.status)}>{statusLabel(row.status)}</StatusBadge>,
          issues: (
            <>
              {row.issues.join(" ")}
              {row.status === "imported" && row.agentId ? (
                <>
                  {" "}
                  <Link href={onboardingHref(kind, row.agentId)}>Complete onboarding</Link>
                </>
              ) : null}
            </>
          ),
        },
      }))}
    />
  );
}

export function onboardingHref(kind: "main-agent" | "sub-agent", id: string): string {
  return kind === "main-agent" ? `/platform/main-agents/${id}?onboarding=1` : `/agent/sub-agents/${id}?onboarding=1`;
}

function statusLabel(status: ImportRow["status"]): string {
  if (status === "warning") {
    return "Ready with onboarding warnings";
  }
  if (status === "blocked") {
    return "Blocked";
  }
  if (status === "skipped") {
    return "Skipped";
  }
  if (status === "imported") {
    return "Imported";
  }
  return "Ready";
}

function statusTone(status: ImportRow["status"]): "success" | "warning" | "danger" | "neutral" {
  if (status === "ready" || status === "imported") {
    return "success";
  }
  if (status === "warning") {
    return "warning";
  }
  if (status === "blocked") {
    return "danger";
  }
  return "neutral";
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isPreview(value: unknown): value is Preview {
  return Boolean(value && typeof value === "object" && "batchId" in value && "totals" in value && "rows" in value);
}

function isResult(value: unknown): value is Result {
  return Boolean(value && typeof value === "object" && "imported" in value && "rows" in value);
}

function errorText(value: unknown): string {
  if (value && typeof value === "object" && "error" in value && typeof value.error === "string" && value.error !== "invalid_request") {
    return value.error;
  }
  return "The workbook could not be imported.";
}
