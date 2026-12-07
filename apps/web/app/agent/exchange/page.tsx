"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { Button, InlineAlert, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";

type ExchangeQuote = {
  operatingCountry: string | null;
  currencyCode: string | null;
  locked: boolean;
  rate: string | null;
  marketRate: string | null;
  marketAt: string | null;
};

const previewQuote: ExchangeQuote = {
  operatingCountry: "KE",
  currencyCode: "KES",
  locked: false,
  rate: null,
  marketRate: "129.25",
  marketAt: null,
};

export default function ExchangeRatePage() {
  const session = useSession();
  const [quote, setQuote] = useState<ExchangeQuote | null>(entryPreview ? previewQuote : null);
  const [rate, setRate] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function headers(): HeadersInit {
    return { "x-membership-id": readMembershipId() };
  }

  useEffect(() => {
    if (entryPreview || !session.token || !readMembershipId()) {
      return;
    }
    void apiRequest<ExchangeQuote>("/agent/exchange", session.token, { headers: headers() }).then((result) => {
      if (!result.ok) {
        setError(exchangeError(result.error, "load"));
        return;
      }
      setQuote(result.data);
      setRate(result.data.rate ?? "");
      setError("");
    });
  }, [session.token]);

  async function save(): Promise<void> {
    if (!quote || quote.locked) {
      return;
    }
    setPending(true);
    setNotice("");
    setError("");
    if (entryPreview) {
      setPending(false);
      setNotice("This preview does not change the rate.");
      return;
    }
    const result = await apiRequest<ExchangeQuote>("/agent/exchange", session.token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ rate }),
    });
    setPending(false);
    if (!result.ok) {
      setError(exchangeError(result.error, "save"));
      return;
    }
    setQuote(result.data);
    setRate(result.data.rate ?? rate);
    setNotice(
      result.data.rate
        ? `Saved. 1 USD = ${result.data.rate} ${result.data.currencyCode ?? ""}. This does not move money.`
        : "Saved.",
    );
  }

  const market = quote?.marketRate
    ? `1 USD = ${quote.marketRate} ${quote.currencyCode ?? ""}`
    : "The market rate is unavailable.";

  return (
    <FormPage
      className="ui-settings"
      header={
        <PageHeader
          title="Exchange rate"
          description="Sending amounts are in USD for every region. This rate is how much of this main agent's currency equals 1 USD. Saving it does not move money or change a balance."
        />
      }
    >
      <div className="ui-form ui-exchange">
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
        {!quote ? <p className="ui-loading" role="status">Loading the exchange rate.</p> : null}
        {quote && !quote.operatingCountry ? (
          <p>Set this main agent's operating country on the legal profile before choosing a rate.</p>
        ) : null}
        {quote && quote.operatingCountry && !quote.currencyCode ? (
          <p>This operating country does not have an exchange currency yet.</p>
        ) : null}
        {quote?.currencyCode ? (
          <>
            <p>
              Operating country {quote.operatingCountry}. Local currency {quote.currencyCode}.
              {quote.marketAt ? ` Market rate as of ${quote.marketAt}.` : ""}
            </p>
            <label>
              Market rate
              <input value={market} readOnly />
            </label>
            {quote.locked ? (
              <p>This main agent uses USD. The rate against USD is 1.00.</p>
            ) : (
              <label>
                Your rate, {quote.currencyCode} per 1 USD
                <input value={rate} onChange={(event) => setRate(event.target.value)} inputMode="decimal" />
              </label>
            )}
            {quote.locked ? null : (
              <Button pending={pending} disabled={pending || rate.trim().length === 0} onClick={() => void save()}>
                {pending ? "Saving..." : "Save rate"}
              </Button>
            )}
          </>
        ) : null}
      </div>
    </FormPage>
  );
}

function exchangeError(code: string, action: "load" | "save"): string {
  if (code === "rate") {
    return "Enter a rate greater than zero, with at most six decimal places.";
  }
  if (code === "operating_country") {
    return "Set this main agent's operating country before choosing a rate.";
  }
  if (code === "currency") {
    return "This operating country does not have an exchange currency yet.";
  }
  if (code === "not_ready") {
    return "The exchange rate cannot be saved because the server has not been updated yet.";
  }
  if (code === "forbidden") {
    return "A main-agent administrator sets this rate.";
  }
  return action === "save" ? "The exchange rate could not be saved." : "The exchange rate could not be loaded.";
}
