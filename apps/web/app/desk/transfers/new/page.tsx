"use client";

import { digitPlaceholder, maskNationalDigits, mobileEntry, normalizeBusinessPhone } from "@remit/contracts";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiDownload, apiRequest, formatMinor, idempotencyKey } from "../../../lib/api";
import { cancelTransfer, completeTransfer } from "../../../lib/transfer-complete";
import { useCityCatalog } from "../../../lib/city-catalog";
import { useCountryCatalog } from "../../../lib/country-catalog";
import {
  emptyCounterTransfer,
  readCounterTransfer,
  readSendPageTransfer,
  subscribeFreshTransfer,
  writeCounterTransfer,
  type CounterParty,
  type CounterTransfer,
} from "../../../lib/counter-transfer";
import { capacityText, type Capacity } from "../../../lib/dashboard-view";
import { formatMinorUnits, toMinorUnits } from "../../../lib/money";
import {
  applyReceiver,
  applySender,
  canReviewTransfer,
  classifyWorkplace,
  clearTransferParties,
  maskMobile,
  setupBanner,
  type WorkplaceLoad,
} from "../../../lib/send-money";
import { useSession } from "../../../lib/session";
import { entryPreview } from "../../../ui/preview-principals";
import { readMembershipId, subscribeMembership } from "../../../lib/workspace";
import { Button, ButtonLink, InlineAlert, PageHeader } from "../../../ui/components";
import { LoadingState } from "../../../ui/states";
import { useSaveLock } from "../../../ui/use-save-lock";
import { IssuedReceiptSlip } from "../../../ui/issued-receipt";
import { RegisterSenderDialog, type RegisteredSender } from "../../intake/register-sender";

type Lookup = {
  customer: { customerId: string; givenName: string; familyName: string; mobile: string | null; documentOnFile?: boolean };
};

type ReceiverItem = Lookup["customer"] & { residenceCountry: string | null };

type ReceiverPage = { items: ReceiverItem[]; nextCursor: string | null };

type Purpose = { code: string; label: string; explanationRequired: boolean };

type DeskQuote =
  | {
      available: true;
      id: string;
      expiresAt: string;
      principalMinor: string;
      feeMinor: string;
      totalMinor: string;
      chargedPercent: string;
      currencyCode: string;
      toCountry: string;
      offer: { grantId: string; label: string } | null;
    }
  | { available: false; explanation: string };

function partyName(party: { givenName: string; familyName: string }): string {
  return `${party.givenName} ${party.familyName}`.trim();
}

function usable(party: CounterParty | null): CounterParty | null {
  return party?.customerId ? party : null;
}

function PayoutPlaceFields({
  countries,
  country,
  city,
  cities,
  citiesReady,
  onCountry,
  onCity,
}: {
  countries: Array<{ code: string; name: string }>;
  country: string;
  city: string;
  cities: string[];
  citiesReady: boolean;
  onCountry: (code: string) => void;
  onCity: (city: string) => void;
}) {
  return (
    <>
      <label>
        Receiver country
        <select value={country} onChange={(event) => onCountry(event.target.value)}>
          <option value="">Choose a country</option>
          {countries.map((item) => (
            <option key={item.code} value={item.code}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {country ? (
      <label>
        City
        <select value={city} onChange={(event) => onCity(event.target.value)}>
          <option value="">Choose a city</option>
          {cities.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>
      ) : null}
      {countries.length === 0 ? <p className="send-note">No country is listed yet.</p> : null}
      {citiesReady && country && cities.length === 0 ? <p className="send-note">No city is listed for this country.</p> : null}
    </>
  );
}

function countryLabel(code: string | null, names: Map<string, string>): string {
  if (!code) {
    return "";
  }
  return names.get(code) ?? code;
}

function destinationLimitNote(
  data: {
    perTransactionExceeded?: boolean;
    monthlyExceeded?: boolean;
    limitMinor?: number | null;
    monthlyLimitMinor?: number | null;
    currencyCode?: string;
  },
  country: string,
  names: Map<string, string>,
  fallbackCurrency: string,
): string {
  const currency = data.currencyCode && /^[A-Z]{3}$/.test(data.currencyCode) ? data.currencyCode : fallbackCurrency;
  const place = countryLabel(country, names);
  const parts: string[] = [];
  if (data.perTransactionExceeded) {
    parts.push(
      typeof data.limitMinor === "number"
        ? `above the ${formatMinor(data.limitMinor, currency)} amount per transfer`
        : "above the amount per transfer",
    );
  }
  if (data.monthlyExceeded) {
    parts.push(
      typeof data.monthlyLimitMinor === "number"
        ? `above the ${formatMinor(data.monthlyLimitMinor, currency)} monthly cap for sends to ${place}`
        : `above the monthly cap for sends to ${place}`,
    );
  }
  if (parts.length === 0) {
    const limit = typeof data.limitMinor === "number" ? formatMinor(data.limitMinor, currency) : "country";
    return `This amount is above the ${limit} limit for ${place}. The main agent must approve it before the receiver can collect.`;
  }
  return `This send to ${place} is ${parts.join(" and ")}. The main agent must approve it before the receiver can collect. A send to another country is outside this rule.`;
}

export default function NewTransferPage() {
  const session = useSession();
  const token = session.token;
  const catalogCountries = useCountryCatalog(token);
  const countryNames = new Map(catalogCountries.map((country) => [country.code, country.name]));
  const platformAdmin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;
  const [membershipId, setMembershipId] = useState("");
  const [draft, setDraft] = useState<CounterTransfer>(() => readSendPageTransfer());
  const [setup, setSetup] = useState<WorkplaceLoad>({ status: "loading" });
  const [senderDigits, setSenderDigits] = useState("");
  const [senderMiss, setSenderMiss] = useState(false);
  const [registerSender, setRegisterSender] = useState<{ mobile: string; digits: string; calling: string } | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [pendingNote, setPendingNote] = useState("");
  const [receivers, setReceivers] = useState<ReceiverItem[]>([]);
  const [receiverCursor, setReceiverCursor] = useState<string | null>(null);
  const [receiverQuery, setReceiverQuery] = useState("");
  const [receiverListError, setReceiverListError] = useState("");
  const [receiversLoaded, setReceiversLoaded] = useState(false);
  const [existingError, setExistingError] = useState("");
  const [receiverMiss, setReceiverMiss] = useState(false);
  const [receiverNote, setReceiverNote] = useState("");
  const [enterNewReceiver, setEnterNewReceiver] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [purposes, setPurposes] = useState<Purpose[]>([]);
  const [purposeError, setPurposeError] = useState("");
  const [amountError, setAmountError] = useState("");
  const [eligibility, setEligibility] = useState<{ decision: string; notice: string; amount: string } | null>(null);
  const [countryLimitNote, setCountryLimitNote] = useState("");
  const [destinationCountry, setDestinationCountry] = useState(() => readCounterTransfer().destinationCountry ?? "");
  const [destinationCity, setDestinationCity] = useState(() => readCounterTransfer().destinationCity ?? "");
  const destinationCityCatalog = useCityCatalog(token, destinationCountry);
  const destinationCityNames = destinationCityCatalog.cities.map((city) => city.name);
  const destinationCityKey = destinationCityNames.join("\n");
  const [chosenGrantId, setChosenGrantId] = useState<string | null>(null);
  const [deskQuote, setDeskQuote] = useState<DeskQuote | null>(null);
  const [capacity, setCapacity] = useState<Capacity | null>(null);
  const [capacityCurrency, setCapacityCurrency] = useState("");
  const [capacityExponent, setCapacityExponent] = useState<number | null>(null);
  const [capacityNote, setCapacityNote] = useState("");
  const [receiverFirst, setReceiverFirst] = useState("");
  const [receiverMiddle, setReceiverMiddle] = useState("");
  const [receiverLast, setReceiverLast] = useState("");
  const [receiverDigits, setReceiverDigits] = useState("");
  const receiverIntakeId = useRef("");
  const listGeneration = useRef(0);
  const quoteGeneration = useRef(0);
  const formEpoch = useRef(0);
  const lookupGeneration = useRef(0);
  const [sending, setSending] = useState(false);
  const sendLock = useRef(false);
  const lookup = useSaveLock();
  const [capacityEpoch, setCapacityEpoch] = useState(0);
  const [senderReceipt, setSenderReceipt] = useState<{
    transferId: string;
    lines: string[];
    notice: string;
    error: string;
  } | null>(null);

  function headers(): Record<string, string> {
    return { "x-membership-id": readMembershipId() };
  }

  function chooseCountry(code: string): void {
    setChosenGrantId(null);
    setDestinationCountry(code);
    setDestinationCity("");
    setReceiverDigits("");
    setReceiverMiss(false);
    setExistingError("");
    receiverIntakeId.current = "";
    writeCounterTransfer({ ...readCounterTransfer(), destinationCountry: code, destinationCity: "" });
  }

  function chooseCity(city: string): void {
    setDestinationCity(city);
    setReceiverMiss(false);
    setExistingError("");
    writeCounterTransfer({ ...readCounterTransfer(), destinationCountry, destinationCity: city });
  }

  function remember(next: CounterTransfer): void {
    setDraft(next);
    writeCounterTransfer(next);
  }

  function resetSearch(options?: { keepReceipt?: boolean }): void {
    formEpoch.current += 1;
    listGeneration.current += 1;
    lookupGeneration.current += 1;
    quoteGeneration.current += 1;
    receiverIntakeId.current = "";
    const blank = emptyCounterTransfer();
    setDraft(blank);
    writeCounterTransfer(blank);
    setSenderDigits("");
    setSenderMiss(false);
    setLookupError("");
    setPendingNote("");
    setReceivers([]);
    setReceiverCursor(null);
    setReceiverQuery("");
    setReceiverListError("");
    setReceiversLoaded(false);
    setExistingError("");
    setReceiverMiss(false);
    setReceiverNote("");
    setEnterNewReceiver(false);
    setSelectedCountry(null);
    setPurposeError("");
    setAmountError("");
    setEligibility(null);
    setDestinationCountry("");
    setDestinationCity("");
    setChosenGrantId(null);
    setDeskQuote(null);
    setReceiverFirst("");
    setReceiverMiddle("");
    setReceiverLast("");
    setReceiverDigits("");
    if (!options?.keepReceipt) {
      setSenderReceipt(null);
    }
  }

  async function loadReceivers(senderId: string, query: string, cursor: string | null, append: boolean): Promise<void> {
    const generation = listGeneration.current;
    const params = new URLSearchParams({ limit: "8" });
    const membership = readMembershipId();
    if (membership) {
      params.set("membershipId", membership);
    }
    if (query.trim()) {
      params.set("q", query.trim());
    }
    if (cursor) {
      params.set("cursor", cursor);
    }
    const result = await apiRequest<ReceiverPage>(
      `/served-customers/${senderId}/receivers?${params.toString()}`,
      token,
      { headers: headers() },
    );
    if (generation !== listGeneration.current) {
      return;
    }
    if (!result.ok) {
      setReceiverListError("Unable to load receivers.");
      setReceiversLoaded(true);
      return;
    }
    setReceiverListError("");
    setReceivers((current) => (append ? [...current, ...result.data.items] : result.data.items));
    setReceiverCursor(result.data.nextCursor);
    setReceiversLoaded(true);
  }

  useEffect(() => {
    if (!destinationCityCatalog.ready) {
      return;
    }
    const names = destinationCityKey ? destinationCityKey.split("\n") : [];
    if (names.length !== 1) {
      return;
    }
    const onlyCity = names[0] ?? "";
    if (!onlyCity || destinationCity === onlyCity) {
      return;
    }
    setDestinationCity(onlyCity);
    writeCounterTransfer({ ...readCounterTransfer(), destinationCountry, destinationCity: onlyCity });
  }, [destinationCity, destinationCityCatalog.ready, destinationCityKey, destinationCountry]);

  useEffect(() => {
    setMembershipId(readMembershipId());
    return subscribeMembership(() => {
      listGeneration.current += 1;
      lookupGeneration.current += 1;
      setReceivers([]);
      setReceiverCursor(null);
      setReceiversLoaded(false);
      setSenderMiss(false);
      setLookupError("");
      setSenderDigits("");
      setReceiverMiss(false);
      setReceiverNote("");
      setEnterNewReceiver(false);
      setExistingError("");
      setSelectedCountry(null);
      setDestinationCountry("");
      setDestinationCity("");
      setChosenGrantId(null);
      setDeskQuote(null);
      setMembershipId(readMembershipId());
      const cleared = { ...clearTransferParties(readCounterTransfer()), destinationCountry: "", destinationCity: "" };
      remember(cleared);
    });
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }
    let active = true;
    setSetup({ status: "loading" });
    if (entryPreview) {
      setSetup({ status: "ready", currencyCode: "USD", currencyExponent: 2, countryCode: "KE", missing: [] });
      return;
    }
    const membership = readMembershipId();
    if (!membership) {
      setSetup({ status: "error" });
      return;
    }
    void apiRequest<{ currencyCode: string | null; currencyExponent: number | null; countryCode: string | null }>("/me/workplace", token, {
      headers: { "x-membership-id": membership },
    }).then((result) => {
      if (!active) {
        return;
      }
      setSetup(classifyWorkplace(result.ok ? { ok: true, data: result.data } : { ok: false }));
    });
    return () => {
      active = false;
    };
  }, [token, membershipId]);

  useEffect(() => {
    if (!token || !membershipId) {
      return;
    }
    let active = true;
    void apiRequest<{
      reporting: { currencyCode: string; currencyExponent: number | null };
      summary: { availableToSend: Capacity };
    }>("/dashboard?limit=1", token, { headers: headers() }).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setCapacity(null);
        setCapacityNote("Unable to load how much this desk can send.");
        return;
      }
      setCapacity(result.data.summary.availableToSend);
      setCapacityCurrency(result.data.reporting.currencyCode);
      setCapacityExponent(result.data.reporting.currencyExponent);
      setCapacityNote("");
    });
    return () => {
      active = false;
    };
  }, [token, membershipId, capacityEpoch]);

  useEffect(() => subscribeFreshTransfer(() => resetSearch()), []);

  useEffect(() => {
    const epoch = formEpoch.current;
    const stored = readCounterTransfer();
    const sender = usable(stored.sender);
    const receiver = usable(stored.receiver);
    setDraft({ ...stored, sender, receiver });
    if (!token) {
      return;
    }
    if (sender?.customerId) {
      void loadReceivers(sender.customerId, "", null, false);
    }
    if (!stored.pendingIntakeId || !stored.pendingSlot) {
      return;
    }
    void apiRequest<{
      operatorStatus: string;
      firstName: string | null;
      lastName: string | null;
      mobile: string | null;
      customerId: string | null;
      captureMode: string;
      residenceCountry: string | null;
      residenceRegion: string | null;
    }>(`/customer-intakes/${stored.pendingIntakeId}`, token, { headers: headers() }).then((result) => {
      if (epoch !== formEpoch.current || !result.ok) {
        return;
      }
      if (!result.data.customerId) {
        setPendingNote("Verification is still in progress for this transfer.");
        return;
      }
      const party: CounterParty = {
        customerId: result.data.customerId,
        givenName: result.data.firstName ?? "",
        familyName: result.data.lastName ?? "",
        mobile: result.data.mobile,
        awaiting: false,
      };
      const current = readCounterTransfer();
      const receiverPlace = current.pendingSlot === "receiver" && /^[A-Z]{2}$/.test(result.data.residenceCountry ?? "")
        ? {
            destinationCountry: (result.data.residenceCountry ?? "").trim(),
            destinationCity: result.data.residenceRegion?.trim() ?? "",
          }
        : {};
      const next =
        current.pendingSlot === "receiver"
          ? applyReceiver({ ...current, sender: usable(current.sender) }, party)
          : applySender(current, party);
      if (receiverPlace.destinationCountry) {
        setDestinationCountry(receiverPlace.destinationCountry);
        setDestinationCity(receiverPlace.destinationCity);
      }
      remember({ ...next, ...receiverPlace, pendingSlot: null, pendingIntakeId: "" });
      setPendingNote("");
      setSenderMiss(false);
      if (next.sender?.customerId) {
        listGeneration.current += 1;
        setReceivers([]);
        setReceiversLoaded(false);
        void loadReceivers(next.sender.customerId, "", null, false);
      }
    });
  }, [token]);

  useEffect(() => {
    const sender = usable(draft.sender);
    if (!token || !sender || setup.status !== "ready" || !setup.currencyCode) {
      return;
    }
    void apiRequest<Purpose[]>("/transfer-purposes", token).then((result) => {
      setPurposes(result.ok ? result.data : []);
      setPurposeError(result.ok ? "" : "Unable to load transfer purposes.");
    });
  }, [token, draft.sender, setup]);

  function heldReceiverNote(documentOnFile: boolean): string {
    return documentOnFile
      ? "This mobile already has a customer record and a document. The name on file is used. The document is not replaced from this desk."
      : "This mobile already has a customer record. The name on file is used. It can be corrected from their document when they collect.";
  }

  async function findCustomer(
    query: string,
  ): Promise<{ party: CounterParty; documentOnFile: boolean } | { error: string; miss: boolean } | { stale: true }> {
    const value = query.trim();
    if (!value) {
      return { error: "Enter a mobile number or customer reference.", miss: false };
    }
    const generation = ++lookupGeneration.current;
    const params = new URLSearchParams();
    if (value.startsWith("+")) {
      params.set("e164", value);
    } else {
      params.set("customerReference", value);
    }
    const membership = readMembershipId();
    if (membership) {
      params.set("membershipId", membership);
    }
    const result = await apiRequest<Lookup>(`/served-customers?${params.toString()}`, token, { headers: headers() });
    if (generation !== lookupGeneration.current) {
      return { stale: true };
    }
    if (!result.ok) {
      if (result.status === 404) {
        return { error: "", miss: true };
      }
      if (result.status === 400) {
        return { error: "Enter a customer reference or a mobile number starting with +.", miss: false };
      }
      return { error: "Unable to look up that customer.", miss: false };
    }
    return {
      party: {
        customerId: result.data.customer.customerId,
        givenName: result.data.customer.givenName,
        familyName: result.data.customer.familyName,
        mobile: result.data.customer.mobile,
        awaiting: false,
      },
      documentOnFile: result.data.customer.documentOnFile === true,
    };
  }

  async function findSender(event: FormEvent): Promise<void> {
    event.preventDefault();
    setLookupError("");
    setSenderMiss(false);
    const countryCode = currentDeskCountry();
    const entry = countryCode ? mobileEntry(countryCode) : null;
    if (!entry || !countryCode) {
      setLookupError("This desk has no country, so the mobile number cannot be searched.");
      return;
    }
    if (senderDigits.length !== entry.digitCount) {
      setLookupError(`Enter the ${entry.digitCount} digits of the mobile number.`);
      return;
    }
    const phone = normalizeBusinessPhone(senderDigits, countryCode);
    if (!phone.ok || !phone.e164) {
      setLookupError("Enter a valid mobile number for this country.");
      return;
    }
    const senderNumber = phone.e164;
    await lookup.run(async () => {
      const found = await findCustomer(senderNumber);
      if ("stale" in found) {
        return;
      }
      if ("error" in found) {
        setLookupError(found.error);
        setSenderMiss(found.miss);
        return;
      }
      listGeneration.current += 1;
      setReceivers([]);
      setReceiverCursor(null);
      setReceiversLoaded(false);
      setReceiverQuery("");
      setSelectedCountry(null);
      remember(applySender(readCounterTransfer(), found.party));
      void loadReceivers(found.party.customerId, "", null, false);
    }, "sender");
  }

  function changeSender(): void {
    listGeneration.current += 1;
    lookupGeneration.current += 1;
    setReceivers([]);
    setReceiverCursor(null);
    setReceiversLoaded(false);
    setReceiverQuery("");
    setSelectedCountry(null);
    setSenderMiss(false);
    setLookupError("");
    setSenderDigits("");
    setReceiverMiss(false);
    setReceiverNote("");
    setEnterNewReceiver(false);
    setExistingError("");
    remember(clearTransferParties(readCounterTransfer()));
  }

  function chooseReceiver(item: ReceiverItem): void {
    setReceiverMiss(false);
    setReceiverNote("");
    setEnterNewReceiver(false);
    setExistingError("");
    const residence = item.residenceCountry && /^[A-Z]{2}$/.test(item.residenceCountry) ? item.residenceCountry : "";
    setSelectedCountry(residence || item.residenceCountry);
    const current = readCounterTransfer();
    if (!current.destinationCountry && residence) {
      setDestinationCountry(residence);
      setDestinationCity("");
    }
    remember(
      applyReceiver(
        {
          ...current,
          destinationCountry: current.destinationCountry || residence,
          destinationCity: current.destinationCountry ? current.destinationCity : "",
        },
        { ...item, awaiting: false },
      ),
    );
  }

  async function findReceiverByMobile(): Promise<void> {
    setExistingError("");
    setReceiverMiss(false);
    setReceiverNote("");
    const entry = mobileEntry(destinationCountry);
    if (!destinationCountry || !entry) {
      setExistingError("Choose the receiver country first.");
      return;
    }
    if (!destinationCityNames.includes(destinationCity)) {
      setExistingError(
        destinationCityCatalog.ready && destinationCityNames.length === 0
          ? "No city is listed for this country."
          : "Choose the city.",
      );
      return;
    }
    if (receiverDigits.length !== entry.digitCount) {
      setExistingError(`Enter the ${entry.digitCount} digits of the mobile number.`);
      return;
    }
    const phone = normalizeBusinessPhone(receiverDigits, destinationCountry);
    if (!phone.ok || !phone.e164) {
      setExistingError("Enter a valid mobile number for this country.");
      return;
    }
    if (phone.e164 === usable(draft.sender)?.mobile) {
      setExistingError("The receiver is a different person from the sender.");
      return;
    }
    const receiverNumber = phone.e164;
    await lookup.run(async () => {
      const found = await findCustomer(receiverNumber);
      if ("stale" in found) {
        return;
      }
      if ("error" in found) {
        if (found.miss) {
          setReceiverMiss(true);
          return;
        }
        setExistingError(found.error);
        return;
      }
      if (found.party.customerId === usable(draft.sender)?.customerId) {
        setExistingError("The receiver is a different person from the sender.");
        return;
      }
      setSelectedCountry(destinationCountry);
      setReceiverNote(heldReceiverNote(found.documentOnFile));
      remember(applyReceiver(readCounterTransfer(), found.party));
    }, "receiver");
  }

  function applyRegisteredSender(sender: RegisteredSender): void {
    listGeneration.current += 1;
    setReceivers([]);
    setReceiverCursor(null);
    setReceiversLoaded(false);
    setReceiverQuery("");
    setSelectedCountry(null);
    setSenderMiss(false);
    setLookupError("");
    remember(applySender(readCounterTransfer(), {
      customerId: sender.customerId,
      givenName: sender.givenName,
      familyName: sender.familyName,
      mobile: sender.mobile,
      awaiting: false,
    }));
    void loadReceivers(sender.customerId, "", null, false);
    setRegisterSender(null);
  }

  const sender = usable(draft.sender);
  const receiver = usable(draft.receiver);
  const currencyCode = setup.status === "ready" ? setup.currencyCode : null;
  const exponent = setup.status === "ready" ? setup.currencyExponent : null;
  const selectedPurpose = purposes.find((purpose) => purpose.code === draft.purposeCode);
  const minor = exponent === null ? null : toMinorUnits(draft.amount, exponent);
  const reviewAllowed = canReviewTransfer(setup);
  const canSetFees = session.principal?.platformRoles.includes("PLATFORM_FINANCE") === true;
  const receiverPhone = mobileEntry(destinationCountry);
  const creditAmount = capacity?.amountMinor != null && /^-?\d+$/.test(capacity.amountMinor) ? BigInt(capacity.amountMinor) : null;
  const creditOpen = entryPreview || (capacity?.state === "available" && creditAmount !== null && creditAmount > 0n);

  async function ensureReceiverCustomer(): Promise<CounterParty | null> {
    const existing = usable(readCounterTransfer().receiver);
    if (existing) {
      return existing;
    }
    if (!placeReady) {
      setAmountError(destinationCityCatalog.ready && destinationCityNames.length === 0
        ? "No city is listed for this country."
        : "Choose the receiver country and city.");
      return null;
    }
    const phone = receiverPhone ? normalizeBusinessPhone(receiverDigits, destinationCountry) : null;
    if (!phone?.ok || !phone.e164) {
      setAmountError("Enter the receiver mobile number.");
      return null;
    }
    if (phone.e164 === usable(draft.sender)?.mobile) {
      setAmountError("The receiver is a different person from the sender.");
      return null;
    }
    const found = await findCustomer(phone.e164);
    if ("stale" in found) {
      return null;
    }
    if (!("error" in found)) {
      if (found.party.customerId === usable(draft.sender)?.customerId) {
        setAmountError("The receiver is a different person from the sender.");
        return null;
      }
      setSelectedCountry(destinationCountry);
      setReceiverNote(heldReceiverNote(found.documentOnFile));
      remember(applyReceiver(readCounterTransfer(), found.party));
      return found.party;
    }
    if (!found.miss) {
      setAmountError(found.error || "Unable to look up that receiver.");
      return null;
    }
    const firstName = receiverFirst.trim();
    const lastName = receiverLast.trim();
    if (!firstName || !lastName) {
      setAmountError("Enter the receiver's first and last name.");
      return null;
    }
    let intakeId = receiverIntakeId.current;
    if (!intakeId) {
      const created = await apiRequest<{ id: string }>("/customer-intakes", token, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          capture: "device",
          residenceCountry: destinationCountry,
          residenceRegion: destinationCity,
          intakeRole: "RECEIVER",
        }),
      });
      if (!created.ok) {
        setAmountError(created.error === "no_approved_form"
          ? "No published sender form is available for this outlet. Ask a platform administrator to publish a default sender form."
          : "Unable to register the receiver.");
        return null;
      }
      intakeId = created.data.id;
      receiverIntakeId.current = intakeId;
    }
    const body = {
      firstName,
      middleName: receiverMiddle.trim() || null,
      lastName,
      mobile: phone.e164,
      residenceCountry: destinationCountry,
      residenceRegion: destinationCity,
      answers: {},
      confirmNames: true,
    };
    const saved = await apiRequest(`/customer-intakes/${intakeId}`, token, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!saved.ok) {
      setAmountError("The receiver was not saved.");
      return null;
    }
    const submitted = await apiRequest(`/customer-intakes/${intakeId}/submission`, token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!submitted.ok) {
      setAmountError(submitted.error === "field_required"
        ? "The receiver form is missing a required detail."
        : "The receiver was not submitted.");
      return null;
    }
    const approved = await apiRequest<{ customerId: string }>(`/customer-intakes/${intakeId}/approval`, token, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({}),
    });
    if (!approved.ok) {
      setAmountError(approved.error === "possible_match"
        ? "These details match an existing customer. Confirm that match before sending. Nothing was merged."
        : "The receiver is not ready to use on this transfer.");
      return null;
    }
    const party: CounterParty = {
      customerId: approved.data.customerId,
      givenName: firstName,
      familyName: lastName,
      mobile: phone.e164,
      awaiting: false,
    };
    setSelectedCountry(destinationCountry);
    remember(applyReceiver(readCounterTransfer(), party));
    return party;
  }
  const placeReady = /^[A-Z]{2}$/.test(destinationCountry) && destinationCityNames.includes(destinationCity);
  const quoteMatches =
    deskQuote?.available === true &&
    minor !== null &&
    placeReady &&
    deskQuote.principalMinor === minor &&
    deskQuote.toCountry === destinationCountry &&
    Date.parse(deskQuote.expiresAt) > Date.now();

  useEffect(() => {
    if (!token || !minor || !destinationCountry || !currencyCode) {
      setDeskQuote(null);
      return;
    }
    const generation = quoteGeneration.current + 1;
    quoteGeneration.current = generation;
    setDeskQuote(null);
    const timer = window.setTimeout(() => {
      void (async () => {
        const result = await apiRequest<DeskQuote>("/transfer-quotes", token, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            toCountry: destinationCountry,
            principalMinor: Number(minor),
            chosenGrantId,
          }),
        });
        if (generation !== quoteGeneration.current) {
          return;
        }
        setDeskQuote(
          result.ok
            ? result.data
            : { available: false, explanation: "A fee could not be calculated. The transfer cannot be submitted." },
        );
      })();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [token, minor, destinationCountry, chosenGrantId, membershipId, currencyCode]);

  useEffect(() => {
    if (entryPreview || !token || !minor || !destinationCountry || !currencyCode) {
      setCountryLimitNote("");
      return;
    }
    let cancelled = false;
    const amount = minor;
    const country = destinationCountry;
    void apiRequest<{
      exceeded?: boolean;
      perTransactionExceeded?: boolean;
      monthlyExceeded?: boolean;
      limitMinor?: number | null;
      monthlyLimitMinor?: number | null;
      currencyCode?: string;
    }>(
      "/transfers/destination-limit-preview",
      token,
      {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          countryCode: country,
          sourceAmountMinor: Number(amount),
          currencyCode,
          ...(sender?.customerId ? { senderCustomerId: sender.customerId } : {}),
        }),
      },
    ).then((result) => {
      if (cancelled) {
        return;
      }
      setCountryLimitNote(result.ok && result.data.exceeded ? destinationLimitNote(result.data, country, countryNames, currencyCode) : "");
    });
    return () => {
      cancelled = true;
    };
  }, [token, minor, destinationCountry, currencyCode, membershipId, catalogCountries, sender?.customerId]);
  const showReceiverSearch = receiverQuery.trim().length > 0 || receivers.length >= 8 || receiverCursor !== null;
  const unlinkedReceiver = receiversLoaded && receivers.length === 0;
  const showNewReceiver = !receiver && (unlinkedReceiver || enterNewReceiver || receiverListError !== "");
  const cityChosen = destinationCityNames.includes(destinationCity);
  const showReceiverMobile = showNewReceiver && receiverPhone !== null && cityChosen;
  const senderEntry = mobileEntry(currentDeskCountry() ?? "");
  const parsedSender = senderEntry && currentDeskCountry()
    ? normalizeBusinessPhone(senderDigits, currentDeskCountry() ?? undefined)
    : null;
  const missedSender = senderMiss && parsedSender?.ok && parsedSender.e164 && senderEntry
    ? { e164: parsedSender.e164, digits: senderDigits, callingCode: senderEntry.callingCode }
    : null;

  function currentDeskCountry(): string | null {
    if (setup.status === "ready" && setup.countryCode) {
      return setup.countryCode;
    }
    return entryPreview ? "KE" : null;
  }

  function openRegisterSender(): void {
    setRegisterSender({
      mobile: parsedSender?.ok && parsedSender.e164 ? parsedSender.e164 : "",
      digits: senderDigits,
      calling: senderEntry?.callingCode ?? "",
    });
  }

  return (
    <section className="send-flow">
      <PageHeader
        title="Send money"
        action={
          <span className="print-hide">
            <ButtonLink href="/desk/transfers/report" variant="secondary">
              Today's transfers
            </ButtonLink>
          </span>
        }
      />
      {senderReceipt ? (
        <IssuedReceiptSlip
          lines={senderReceipt.lines}
          notice={senderReceipt.notice}
          error={senderReceipt.error}
          extra={
            senderReceipt.error ? (
              <p className="print-hide">
                <Link href={`/desk/transfers/${senderReceipt.transferId}`}>Open transfer</Link>
              </p>
            ) : null
          }
          onPrint={() => window.print()}
          onPdf={() => {
            void apiDownload(`/transfers/${senderReceipt.transferId}/issued-receipt.pdf?type=SEND`, token).then((result) => {
              if (!result.ok) {
                setSenderReceipt((current) =>
                  current ? { ...current, error: "The receipt PDF could not be downloaded." } : current,
                );
                return;
              }
              const url = URL.createObjectURL(result.blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = result.fileName;
              link.click();
              URL.revokeObjectURL(url);
            });
          }}
          onDismiss={() => setSenderReceipt(null)}
        />
      ) : null}
      {setup.status === "loading" ? <LoadingState label="Checking workspace setup." /> : null}
      {setup.status === "error" ? <InlineAlert tone="danger">Unable to load the workspace setup.</InlineAlert> : null}
      {setup.status === "ready" && setup.missing.length > 0 ? (
        <InlineAlert tone="info">
          {setupBanner(setup.missing)}{" "}
          {platformAdmin && setup.missing.includes("a sending currency") ? (
            <Link href="/platform/settings/sending-rules">Open sending rules.</Link>
          ) : null}{" "}
          {!platformAdmin ? "Ask a platform administrator to complete this setup." : null}
        </InlineAlert>
      ) : null}
      {pendingNote ? <p className="send-note">{pendingNote}</p> : null}
      <div className="send-capacity">
        <span>Available to send</span>
        <strong>{capacity ? capacityText(capacity, capacityCurrency, capacityExponent) : capacityNote || "Loading"}</strong>
      </div>

      {creditOpen ? (
        sender ? (
          <>
            <div className="send-sender">
              <div className="send-row">
                <strong>{partyName(sender)}</strong>
                <span>{maskMobile(sender.mobile)}</span>
                <Button variant="quiet" onClick={changeSender}>
                  Change
                </Button>
              </div>
            </div>
            <form className="send-columns" onSubmit={async (event) => {
                  event.preventDefault();
                  setAmountError("");
                  if (!currencyCode || exponent === null) {
                    return;
                  }
                  if (!minor) {
                    setAmountError("Enter the send amount in the currency's decimal places.");
                    return;
                  }
                  if (!draft.purposeCode) {
                    setAmountError("Choose a purpose of transfer.");
                    return;
                  }
                  if (selectedPurpose?.explanationRequired && draft.explanation.trim().length === 0) {
                    setAmountError("Other needs an explanation.");
                    return;
                  }
                  if (!quoteMatches || !deskQuote || deskQuote.available !== true) {
                    setAmountError(
                      deskQuote && deskQuote.available === false
                        ? deskQuote.explanation
                        : "The fee is not ready. Review stays closed until a current quote is shown.",
                    );
                    return;
                  }
                  if (sendLock.current) {
                    return;
                  }
                  sendLock.current = true;
                  setSending(true);
                  let current = eligibility?.amount === minor ? eligibility : null;
                  if (!current) {
                    const preview = await apiRequest<{ decision: string; notice: string }>(
                      "/transfers/sender-limit-preview",
                      token,
                      {
                        method: "POST",
                        headers: headers(),
                        body: JSON.stringify({ senderCustomerId: sender.customerId, sourceAmountMinor: Number(minor) }),
                      },
                    );
                    if (!preview.ok) {
                      setAmountError("The sending limit could not be checked.");
                      sendLock.current = false;
                    setSending(false);
                      return;
                    }
                    current = { decision: preview.data.decision, notice: preview.data.notice, amount: minor };
                    setEligibility(current);
                  }
                  if (current.decision === "BLOCK_AT_COUNTER") {
                    sendLock.current = false;
                    setSending(false);
                    return;
                  }
                  if (!usable(readCounterTransfer().receiver) && !receiverMiss) {
                    setAmountError("Find the receiver mobile number. The name form opens when nobody matches.");
                    sendLock.current = false;
                    setSending(false);
                    return;
                  }
                  void (async () => {
                    try {
                    const party = await ensureReceiverCustomer();
                    if (!party) {
                      return;
                    }
                    const result = await apiRequest<{ id: string }>("/transfers", token, {
                      method: "POST",
                      headers: { ...headers(), "idempotency-key": idempotencyKey() },
                      body: JSON.stringify({
                        senderCustomerId: sender.customerId,
                        receiverCustomerId: party.customerId,
                        sourceAmountMinor: Number(minor),
                        feeMinor: Number(deskQuote.feeMinor),
                        quoteId: deskQuote.id,
                        destinationCountry,
                        destinationCity,
                      }),
                    });
                    if (!result.ok) {
                      setDeskQuote(null);
                      setAmountError(
                        result.error === "quote_expired"
                          ? "This quote expired. The fee will be calculated again."
                          : result.error === "fee_changed"
                            ? "The reviewed fee no longer matches. Wait for the new quote."
                            : "The transfer was not created. The fee was not assumed to be zero.",
                      );
                      return;
                    }
                    const purpose = await apiRequest(`/transfers/${result.data.id}/purpose`, token, {
                      method: "POST",
                      headers: headers(),
                      body: JSON.stringify({
                        code: draft.purposeCode,
                        explanation: draft.explanation.trim() || null,
                      }),
                    });
                    if (!purpose.ok) {
                      await cancelTransfer(token, result.data.id);
                      setAmountError(purpose.error === "explanation_required" ? "Other needs an explanation." : "Choose a purpose of transfer.");
                      return;
                    }
                    const finished = await completeTransfer(token, result.data.id, {
                      reviewed: false,
                      confirmReview: true,
                    });
                    if (!finished.ok) {
                      if (!finished.message.startsWith("The transfer was submitted.")) {
                        await cancelTransfer(token, result.data.id);
                      }
                      setAmountError(finished.message);
                      return;
                    }
                    const issued = await apiRequest<{ lines: string[] }>(
                      `/transfers/${result.data.id}/issued-receipt?type=SEND`,
                      token,
                      { headers: headers() },
                    );
                    const transferId = result.data.id;
                    resetSearch({ keepReceipt: true });
                    setCapacityEpoch((current) => current + 1);
                    setSenderReceipt({
                      transferId,
                      lines: issued.ok ? issued.data.lines : [],
                      notice: finished.notice,
                      error: issued.ok ? "" : "The sender receipt is not ready to print. Open the transfer and try again.",
                    });
                    } finally {
                      sendLock.current = false;
                    setSending(false);
                    }
                  })();
                }}
              >
                <div className="send-receiver">
                  <h2>Receiver</h2>
                  {receiver ? (
                    <div className="send-row">
                      <strong>{partyName(receiver)}</strong>
                      <span>{countryLabel(selectedCountry, countryNames)}</span>
                      <span>{maskMobile(receiver.mobile)}</span>
                      {receiverNote ? <span className="send-note">{receiverNote}</span> : null}
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setSelectedCountry(null);
                          setReceiverMiss(false);
                          setReceiverNote("");
                          setExistingError("");
                          receiverIntakeId.current = "";
                          remember(applyReceiver(readCounterTransfer(), null));
                        }}
                      >
                        Change
                      </Button>
                    </div>
                  ) : (
                    <>
                      {!receiversLoaded && !receiverListError ? <LoadingState label="Loading receivers." /> : null}
                      {receiverListError ? <InlineAlert tone="danger">{receiverListError}</InlineAlert> : null}
                      {receivers.length > 0 ? (
                        <>
                          {showReceiverSearch ? (
                            <div className="send-search">
                              <label>
                                Search receivers
                                <input
                                  value={receiverQuery}
                                  onChange={(event) => setReceiverQuery(event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key !== "Enter") {
                                      return;
                                    }
                                    event.preventDefault();
                                    listGeneration.current += 1;
                                    setReceiversLoaded(false);
                                    void loadReceivers(sender.customerId, receiverQuery, null, false);
                                  }}
                                />
                              </label>
                              <Button
                                type="button"
                                variant="secondary"
                                onClick={() => {
                                  listGeneration.current += 1;
                                  setReceiversLoaded(false);
                                  void loadReceivers(sender.customerId, receiverQuery, null, false);
                                }}
                              >
                                Search
                              </Button>
                            </div>
                          ) : null}
                        <fieldset className="send-choice">
                          <legend>Receivers from transfers you sent</legend>
                          {receivers.map((item) => (
                            <label key={item.customerId}>
                              <input type="radio" name="receiver" checked={false} onChange={() => chooseReceiver(item)} />
                              <span>{partyName(item)}</span>
                              <span>{countryLabel(item.residenceCountry, countryNames)}</span>
                              <span>{maskMobile(item.mobile)}</span>
                            </label>
                          ))}
                        </fieldset>
                        </>
                      ) : null}
                      {receiverCursor ? (
                        <Button
                          variant="secondary"
                          onClick={() => void loadReceivers(sender.customerId, receiverQuery, receiverCursor, true)}
                        >
                          More
                        </Button>
                      ) : null}
                      {receivers.length > 0 && !enterNewReceiver ? (
                        <Button type="button" variant="secondary" onClick={() => setEnterNewReceiver(true)}>
                          Different receiver
                        </Button>
                      ) : null}
                    </>
                  )}
                  <div className="send-place">
                    <PayoutPlaceFields
                      countries={catalogCountries}
                      country={destinationCountry}
                      city={destinationCity}
                      cities={destinationCityNames}
                      citiesReady={destinationCityCatalog.ready}
                      onCountry={chooseCountry}
                      onCity={chooseCity}
                    />
                    {destinationCountry && !destinationCityCatalog.ready ? <LoadingState label="Loading cities." /> : null}
                  </div>
                  {showReceiverMobile && receiverPhone ? (
                    <div className="send-find">
                      <label>
                        Mobile number
                        <span className="send-phone">
                          <input
                            className="send-calling-code"
                            value={`+${receiverPhone.callingCode}`}
                            readOnly
                            tabIndex={-1}
                            aria-label="Calling code"
                          />
                          <input
                            value={maskNationalDigits(receiverDigits, receiverPhone.groups)}
                            placeholder={digitPlaceholder(receiverPhone.groups)}
                            inputMode="numeric"
                            aria-label="Receiver mobile number"
                            onChange={(event) => {
                              receiverIntakeId.current = "";
                              setReceiverMiss(false);
                              setReceiverNote("");
                              setExistingError("");
                              setReceiverDigits(event.target.value.replace(/\D/g, "").slice(0, receiverPhone.digitCount));
                            }}
                          />
                        </span>
                      </label>
                      <Button type="button" variant="secondary" pending={lookup.busy("receiver")} disabled={lookup.pending} onClick={() => void findReceiverByMobile()}>
                        {lookup.busy("receiver") ? "Loading..." : "Find"}
                      </Button>
                    </div>
                  ) : null}
                  {existingError ? <p className="send-note">{existingError}</p> : null}
                  {receiverMiss && !receiver ? (
                    <>
                      <p className="send-note">No match. Enter the name the sender has. Registration happens with this transfer. The name is corrected from their document when they collect.</p>
                      <div className="send-names">
                        <label>
                          First name
                          <input value={receiverFirst} onChange={(event) => { receiverIntakeId.current = ""; setReceiverFirst(event.target.value); }} />
                        </label>
                        <label>
                          Last name
                          <input value={receiverLast} onChange={(event) => { receiverIntakeId.current = ""; setReceiverLast(event.target.value); }} />
                        </label>
                        <label>
                          Middle name
                          <input value={receiverMiddle} onChange={(event) => { receiverIntakeId.current = ""; setReceiverMiddle(event.target.value); }} />
                        </label>
                      </div>
                    </>
                  ) : null}
                </div>
                <div className="send-transfer">
                  <h2>Transfer</h2>
                  <label>
                    Send amount
                    <input
                      value={draft.amount}
                      onChange={(event) => {
                        setChosenGrantId(null);
                        setEligibility(null);
                        remember({ ...readCounterTransfer(), amount: event.target.value });
                      }}
                      inputMode="decimal"
                    />
                  </label>
                  {currencyCode ? <p className="send-note">Currency {currencyCode}</p> : null}
                  {minor !== null && exponent !== null && currencyCode ? (
                    <p className="send-note">Send amount {formatMinorUnits(minor, exponent, currencyCode)}</p>
                  ) : null}
                  {quoteMatches && deskQuote?.available && exponent !== null && currencyCode ? (
                    <p className="send-note">
                      Amount due {formatMinorUnits(deskQuote.totalMinor, exponent, currencyCode)}
                      {" · "}Fee {deskQuote.chargedPercent}% ({formatMinorUnits(deskQuote.feeMinor, exponent, currencyCode)})
                    </p>
                  ) : null}
                  {deskQuote?.available && deskQuote.offer ? (
                    <Button type="button" variant="secondary" onClick={() => setChosenGrantId(deskQuote.offer?.grantId ?? null)}>
                      {deskQuote.offer.label}
                    </Button>
                  ) : null}
                  {deskQuote && deskQuote.available === false ? (
                    <InlineAlert tone="danger">
                      {deskQuote.explanation}
                      {deskQuote.explanation.startsWith("No approved default fee") ? (
                        <>
                          {" "}
                          A platform finance user sets the default fee, or a corridor rate for this direction, under Settings → Fees & commissions, then publishes it.
                          {canSetFees ? <> <Link href="/platform/settings/fees">Open fees.</Link></> : null}
                        </>
                      ) : null}
                    </InlineAlert>
                  ) : null}
                  <label>
                    Purpose of transfer
                    <select
                      value={draft.purposeCode}
                      onChange={(event) =>
                        remember({ ...readCounterTransfer(), purposeCode: event.target.value, explanation: "" })
                      }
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
                      <input
                        value={draft.explanation}
                        onChange={(event) => remember({ ...readCounterTransfer(), explanation: event.target.value })}
                      />
                    </label>
                  ) : null}
                  {purposeError ? <InlineAlert tone="danger">{purposeError}</InlineAlert> : null}
                  {amountError ? <InlineAlert tone="danger">{amountError}</InlineAlert> : null}
                  {countryLimitNote ? <p className="send-note">{countryLimitNote}</p> : null}
                  {eligibility && eligibility.amount === minor ? <p className="send-note">{eligibility.notice}</p> : null}
                  <div className="send-actions">
                    {reviewAllowed && eligibility?.decision === "BLOCK_AT_COUNTER" && eligibility.amount === minor ? (
                      <Button type="button" variant="secondary" onClick={() => setEligibility(null)}>
                        Edit amount
                      </Button>
                    ) : null}
                    {reviewAllowed && !(eligibility?.decision === "BLOCK_AT_COUNTER" && eligibility.amount === minor) ? (
                      <Button type="submit" pending={sending} disabled={!quoteMatches || sending}>
                        {sending ? "Sending..." : "Submit"}
                      </Button>
                    ) : null}
                    {reviewAllowed && eligibility?.decision === "REQUIRE_APPROVAL" && eligibility.amount === minor ? (
                      <Button type="button" variant="secondary" onClick={() => setEligibility(null)}>
                        Edit amount
                      </Button>
                    ) : null}
                  </div>
                </div>
            </form>
          </>
        ) : (
          <>
            <form className="send-search" onSubmit={(event) => void findSender(event)}>
              <label>
                Mobile number
                <span className="send-phone">
                  <input
                    className="send-calling-code"
                    value={senderEntry ? `+${senderEntry.callingCode}` : ""}
                    readOnly
                    tabIndex={-1}
                    aria-label="Calling code"
                  />
                  <input
                    value={senderEntry ? maskNationalDigits(senderDigits, senderEntry.groups) : ""}
                    placeholder={senderEntry ? digitPlaceholder(senderEntry.groups) : "Country is not set"}
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={!senderEntry}
                    aria-label="Mobile number"
                    onChange={(event) => {
                      const digits = event.target.value.replace(/\D/g, "").slice(0, senderEntry?.digitCount ?? 0);
                      setSenderDigits(digits);
                      setSenderMiss(false);
                      setLookupError("");
                    }}
                  />
                </span>
              </label>
              <div className="send-actions">
                <Button type="submit" pending={lookup.busy("sender")} disabled={lookup.pending}>
                  {lookup.busy("sender") ? "Loading..." : "Find sender"}
                </Button>
                <Button type="button" variant="secondary" onClick={openRegisterSender}>
                  Register sender
                </Button>
              </div>
              <p className="send-note">Search uses the mobile number only. A match is the current number holder. It is not proof of identity.</p>
              {lookupError ? <InlineAlert tone="danger">{lookupError}</InlineAlert> : null}
              {senderMiss && missedSender ? <InlineAlert tone="info">Sender not found. Register sender keeps this mobile number.</InlineAlert> : null}
            </form>
            <p className="send-note">Find the sender to enter the receiver and the amount on this screen.</p>
          </>
        )
      ) : capacity ? (
        <p className="send-note">This desk has no credit to send. The transfer form stays closed until available to send is above zero.</p>
      ) : capacityNote ? (
        <p className="send-note">Available to send could not be loaded, so the transfer form stays closed.</p>
      ) : (
        <LoadingState label="Checking how much this desk can send." />
      )}
      {registerSender ? (
        <RegisterSenderDialog
          initialMobile={registerSender.mobile}
          initialDigits={registerSender.digits}
          initialCalling={registerSender.calling}
          onClose={() => setRegisterSender(null)}
          onRegistered={applyRegisteredSender}
        />
      ) : null}
    </section>
  );
}
