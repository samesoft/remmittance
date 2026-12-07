"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest, dollarsToMinor, formatMinor } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { readMembershipId } from "../../../lib/workspace";
import { Button, InlineAlert, PageHeader } from "../../../ui/components";
import { DetailPage } from "../../../ui/patterns";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";

type Figures = {
  currencyCode: string;
  operatorCapMinor: string | null;
  operatorUsageMinor: string | null;
  operatorHoldsMinor: string | null;
  operatorHeadroomMinor: string | null;
  operatorCapConfigured: boolean;
  branchCapMinor: string | null;
  branchCapConfigured: boolean;
  mainAvailableMinor: string;
};

export default function OperatorLimitPage() {
  const params = useParams<{ membershipId: string }>();
  const session = useSession();
  const [figures, setFigures] = useState<Figures | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const saveLock = useSaveLock();

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  async function load(): Promise<void> {
    const result = await apiRequest<{ figures: Figures }>(
      `/memberships/${params.membershipId}/funding`,
      session.token,
      { headers: headers() },
    );
    setLoaded(true);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setFigures(result.data.figures);
    setError("");
  }

  useEffect(() => {
    if (session.token) {
      void load();
    }
  }, [session.token, params.membershipId]);

  function money(minor: string | null, empty: string): string {
    if (minor === null) {
      return empty;
    }
    return formatMinor(Number(minor), figures?.currencyCode ?? "USD");
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const amountMinor = dollarsToMinor(amount);
    if (amountMinor === undefined) {
      setError("Enter a cap in dollars and cents. Use 0 when this operator cannot spend.");
      return;
    }
    await saveLock.run(async () => {
      const result = await apiRequest(`/memberships/${params.membershipId}/operator-limit`, session.token, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({ amountMinor, currencyCode: "USD" }),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setAmount("");
      await load();
    }, "save");
  }

  async function clearCap(): Promise<void> {
    await saveLock.run(async () => {
      const result = await apiRequest(`/memberships/${params.membershipId}/operator-limit/removal`, session.token, {
        method: "POST",
        headers: headers(),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await load();
    }, "clear");
  }

  return (
    <DetailPage
      header={
        <PageHeader
          title="Spending limit"
          description="No individual cap means the branch cap and the main-agent funding still apply. Zero means no spending."
          breadcrumb={
            <ol>
              <li>
                <Link href="/branch/users">Branch users</Link>
              </li>
              <li aria-current="page">Spending limit</li>
            </ol>
          }
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {!loaded && !error ? <LoadingState label="Loading the spending limit." /> : null}
      {figures ? (
        <table>
          <tbody>
            <tr>
              <th>Individual cap</th>
              <td>{figures.operatorCapConfigured ? money(figures.operatorCapMinor, "") : "No individual cap"}</td>
            </tr>
            <tr>
              <th>Outstanding usage</th>
              <td>{money(figures.operatorUsageMinor, "0")}</td>
            </tr>
            <tr>
              <th>Holds</th>
              <td>{money(figures.operatorHoldsMinor, "0")}</td>
            </tr>
            <tr>
              <th>Remaining headroom</th>
              <td>
                {figures.operatorCapConfigured ? money(figures.operatorHeadroomMinor, "") : "No individual cap"}
              </td>
            </tr>
            <tr>
              <th>Branch cap</th>
              <td>{figures.branchCapConfigured ? money(figures.branchCapMinor, "") : "Not configured"}</td>
            </tr>
            <tr>
              <th>Main-agent funding available</th>
              <td>{money(figures.mainAvailableMinor, "0")}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      <form className="ui-form" onSubmit={save}>
        <label>
          Cap in USD
          <input value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <div className="ui-form-actions">
          <Button type="submit" pending={saveLock.busy("save")} disabled={saveLock.pending}>
            {saveLock.busy("save") ? "Saving..." : "Save individual cap"}
          </Button>
          <Button variant="secondary" pending={saveLock.busy("clear")} disabled={saveLock.pending} onClick={() => void clearCap()}>
            {saveLock.busy("clear") ? "Saving..." : "No individual cap"}
          </Button>
        </div>
      </form>
    </DetailPage>
  );
}
