import { createHmac, timingSafeEqual } from "node:crypto";

export type PayoutAttempt = "accepted" | "rejected" | "unknown";

export type PayoutProvider = {
  submit: (input: { idempotencyKey: string; amountMinor: string; currency: string }) => Promise<PayoutAttempt>;
};

export function createScriptedPayoutProvider(result: PayoutAttempt): PayoutProvider {
  return {
    async submit() {
      return result;
    },
  };
}

export type CallbackFields = {
  amountMinor: number;
  eventId: string;
  idempotencyKey: string;
  outcome: string;
};

export function callbackCanonical(input: CallbackFields): string {
  return JSON.stringify({
    amountMinor: input.amountMinor,
    eventId: input.eventId,
    idempotencyKey: input.idempotencyKey,
    outcome: input.outcome,
  });
}

export function signCallback(secret: string, input: CallbackFields): string {
  return createHmac("sha256", secret).update(callbackCanonical(input)).digest("hex");
}

export function callbackSignatureMatches(secret: string, input: CallbackFields, provided: string): boolean {
  const expected = Buffer.from(signCallback(secret, input), "utf8");
  const actual = Buffer.from(provided, "utf8");
  if (expected.length !== actual.length || secret.length === 0) {
    return false;
  }
  return timingSafeEqual(expected, actual);
}
