"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { Button, InlineAlert, PageHeader, Select } from "../../../ui/components";
import { ListPage } from "../../../ui/patterns";
import { entryPreview } from "../../../ui/preview-principals";

export default function PayoutOtpSettingPage() {
  const session = useSession();
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (entryPreview || !session.token) {
      return;
    }
    void apiRequest<{ enabled: boolean }>("/platform/payout-otp", session.token).then((result) => {
      if (!result.ok) {
        setError(result.error === "forbidden" ? "Only a platform administrator can change this setting." : result.error);
        return;
      }
      setEnabled(result.data.enabled);
      setError("");
    });
  }, [session.token]);

  async function save(): Promise<void> {
    setNotice("");
    setPending(true);
    const result = await apiRequest<{ enabled: boolean }>("/platform/payout-otp", session.token, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error === "forbidden" ? "Only a platform administrator can change this setting." : "The setting could not be saved.");
      return;
    }
    setEnabled(result.data.enabled);
    setError("");
    setNotice(result.data.enabled ? "Payout codes are on." : "Payout codes are off.");
  }

  return (
    <ListPage
      className="ui-settings"
      header={
        <PageHeader
          title="Payout code"
          description="When this is on, the payout desk sends a code to the receiver's current mobile. The operator records the payout only after entering that code with the transfer id. When this is off, the transfer id is enough."
        />
      }
    >
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <label className="ui-field" htmlFor="payout-otp-setting">
        Payout code
        <Select
          id="payout-otp-setting"
          value={enabled ? "on" : "off"}
          onChange={(event) => setEnabled(event.target.value === "on")}
        >
          <option value="off">Off</option>
          <option value="on">On</option>
        </Select>
      </label>
      <Button pending={pending} onClick={() => void save()}>
        {pending ? "Saving..." : "Save"}
      </Button>
    </ListPage>
  );
}
