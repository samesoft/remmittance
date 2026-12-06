export type CounterParty = {
  customerId: string;
  givenName: string;
  familyName: string;
  mobile: string | null;
  awaiting: boolean;
};

export type CounterTransfer = {
  sender: CounterParty | null;
  receiver: CounterParty | null;
  amount: string;
  purposeCode: string;
  explanation: string;
  pendingSlot: "sender" | "receiver" | null;
  pendingIntakeId: string;
  destinationCountry?: string;
  destinationCity?: string;
};

const storageKey = "remit.counterTransfer";

export function emptyCounterTransfer(): CounterTransfer {
  return {
    sender: null,
    receiver: null,
    amount: "",
    purposeCode: "",
    explanation: "",
    pendingSlot: null,
    pendingIntakeId: "",
  };
}

export function readCounterTransfer(): CounterTransfer {
  if (typeof window === "undefined") {
    return emptyCounterTransfer();
  }
  const raw = window.sessionStorage.getItem(storageKey);
  if (!raw) {
    return emptyCounterTransfer();
  }
  try {
    const parsed = JSON.parse(raw) as CounterTransfer;
    return { ...emptyCounterTransfer(), ...parsed };
  } catch {
    return emptyCounterTransfer();
  }
}

const reloadSeenKey = "remit.counterTransfer.reloadSeen";

/** A full reload of Send money drops the saved sender and receiver. Returning from registration keeps the pending intake. */
export function sendPageTransferDecision(input: {
  navigationType: string | undefined;
  navigationStamp: string | undefined;
  seenStamp: string | null;
  stored: CounterTransfer;
}): { seenStamp: string | null; value: CounterTransfer; clear: boolean } {
  if (input.navigationType !== "reload" || !input.navigationStamp || input.seenStamp === input.navigationStamp) {
    return { seenStamp: input.seenStamp, value: input.stored, clear: false };
  }
  if (input.stored.pendingIntakeId) {
    return { seenStamp: input.navigationStamp, value: input.stored, clear: false };
  }
  return { seenStamp: input.navigationStamp, value: emptyCounterTransfer(), clear: true };
}

export function readSendPageTransfer(): CounterTransfer {
  if (typeof window === "undefined") {
    return emptyCounterTransfer();
  }
  const nav = performance.getEntriesByType("navigation").at(0) as PerformanceNavigationTiming | undefined;
  const decision = sendPageTransferDecision({
    navigationType: nav?.type,
    navigationStamp: nav ? String(nav.startTime) : undefined,
    seenStamp: window.sessionStorage.getItem(reloadSeenKey),
    stored: readCounterTransfer(),
  });
  if (decision.seenStamp && decision.seenStamp !== window.sessionStorage.getItem(reloadSeenKey)) {
    window.sessionStorage.setItem(reloadSeenKey, decision.seenStamp);
  }
  if (decision.clear) {
    writeCounterTransfer(decision.value);
  }
  return decision.value;
}

export function writeCounterTransfer(value: CounterTransfer): void {
  window.sessionStorage.setItem(storageKey, JSON.stringify(value));
}

export function clearCounterTransfer(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.sessionStorage.removeItem(storageKey);
}

const freshTransferEvent = "remit:fresh-transfer";

/** Drop the saved send form and tell an open New transfer page to show an empty search. */
export function startFreshTransfer(): void {
  clearCounterTransfer();
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new Event(freshTransferEvent));
}

export function subscribeFreshTransfer(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  window.addEventListener(freshTransferEvent, listener);
  return () => window.removeEventListener(freshTransferEvent, listener);
}
