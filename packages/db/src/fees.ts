export type Rate = {
  numerator: number;
  denominator: number;
};

export type FeeSelector = "preview" | "main-agent" | "operator";

export type FeeRule = {
  id: string;
  rate: Rate;
};

export type PromotionRule = FeeRule & {
  title: string;
  allCorridors: boolean;
  corridors: Array<{ fromCountry: string; toCountry: string }>;
  startsAt: Date;
  endsAt: Date;
};

export type GrantRule = FeeRule & {
  mainAgentId: string;
  fromCountry: string;
  toCountry: string;
  currencyCode: string;
  thresholdMinor: bigint;
  startsAt: Date;
  endsAt: Date;
  allowDelegation: boolean;
  published: boolean;
};

export type QuoteInput = {
  fromCountry: string;
  toCountry: string;
  currencyCode: string;
  principalMinor: bigint;
  mainAgentId: string;
  at: Date;
  selector: FeeSelector;
  defaultFee: FeeRule | null;
  corridorFee: FeeRule | null;
  promotions: PromotionRule[];
  chosenGrantId: string | null;
  chosenGrant: GrantRule | null;
};

export type PricedQuote = {
  status: "priced";
  currencyCode: string;
  principalMinor: string;
  feeMinor: string;
  totalMinor: string;
  base: { source: "default" | "corridor"; ruleId: string; percent: string };
  promotion: { ruleId: string; title: string; percent: string } | null;
  automaticPercent: string;
  offer: { ruleId: string; percent: string; applied: boolean; reason: string } | null;
  chargedPercent: string;
  explanation: string[];
};

export type FeeQuote =
  | PricedQuote
  | { status: "unavailable"; reason: "no_approved_fee"; explanation: string[] }
  | { status: "rejected"; reason: string; explanation: string[] };

const percentPattern = /^\d+(\.\d{1,4})?$/;

export function parsePercent(input: string): Rate | null {
  const trimmed = input.trim();
  if (!percentPattern.test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const scale = 10 ** fraction.length;
  const numerator = Number(whole) * scale + (fraction === "" ? 0 : Number(fraction));
  const denominator = scale * 100;
  if (!Number.isSafeInteger(numerator) || numerator <= 0 || numerator >= denominator) {
    return null;
  }
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

export function formatPercent(rate: Rate): string {
  const scaled = BigInt(rate.numerator) * 10000n;
  const denominator = BigInt(rate.denominator);
  const hundredths = scaled / denominator;
  const remainder = scaled % denominator;
  const shown = remainder * 2n >= denominator ? hundredths + 1n : hundredths;
  const whole = shown / 100n;
  const fraction = (shown % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole.toString();
}

export function compareRates(left: Rate, right: Rate): number {
  const leftSide = BigInt(left.numerator) * BigInt(right.denominator);
  const rightSide = BigInt(right.numerator) * BigInt(left.denominator);
  if (leftSide < rightSide) {
    return -1;
  }
  if (leftSide > rightSide) {
    return 1;
  }
  return 0;
}

export function feeMinor(principalMinor: bigint, rate: Rate): bigint {
  if (principalMinor < 0n) {
    throw new Error("principal");
  }
  const product = principalMinor * BigInt(rate.numerator);
  const denominator = BigInt(rate.denominator);
  const quotient = product / denominator;
  const remainder = product % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export function majorToMinor(major: string, exponent: number): bigint | null {
  const trimmed = major.trim();
  const scale = exponent === 0 ? "" : `(\\.\\d{1,${exponent}})?`;
  if (!new RegExp(`^\\d+${scale}$`).test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const minor = BigInt(whole) * 10n ** BigInt(exponent) + BigInt(fraction.padEnd(exponent, "0") || "0");
  return minor > 0n ? minor : null;
}

export function formatMajor(minor: bigint, exponent: number): string {
  const scale = 10n ** BigInt(exponent);
  const whole = minor / scale;
  if (exponent === 0) {
    return whole.toString();
  }
  const fraction = (minor % scale).toString().padStart(exponent, "0");
  return `${whole}.${fraction}`;
}

export function isTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function zonedLocalToUtc(local: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(local);
  if (!match || !isTimezone(timeZone)) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = zoneOffset(wall, timeZone);
  const second = zoneOffset(wall - first, timeZone);
  return new Date(wall - second);
}

export function formatInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = String(Number(value.hour) % 24).padStart(2, "0");
  return `${value.year}-${value.month}-${value.day} ${hour}:${value.minute}`;
}

export function promotionPhase(at: Date, startsAt: Date, endsAt: Date, published: boolean): "Draft" | "Scheduled" | "Active" | "Ended" {
  if (!published) {
    return "Draft";
  }
  if (at < startsAt) {
    return "Scheduled";
  }
  if (at >= endsAt) {
    return "Ended";
  }
  return "Active";
}

export function quoteFee(input: QuoteInput): FeeQuote {
  if (input.principalMinor <= 0n) {
    return { status: "rejected", reason: "invalid_amount", explanation: ["The principal must be greater than zero."] };
  }
  if (input.chosenGrantId) {
    const rejected = rejectGrant(input);
    if (rejected) {
      return rejected;
    }
  }
  const baseRule = input.corridorFee ?? input.defaultFee;
  if (!baseRule) {
    return {
      status: "unavailable",
      reason: "no_approved_fee",
      explanation: ["No approved default fee or corridor rate covers this direction. The transfer is not free."],
    };
  }
  const baseSource = input.corridorFee ? "corridor" : "default";
  const eligible = input.promotions
    .filter((promotion) => coversCorridor(promotion, input.fromCountry, input.toCountry) && inWindow(input.at, promotion.startsAt, promotion.endsAt))
    .sort((left, right) => compareRates(left.rate, right.rate) || left.id.localeCompare(right.id));
  let automatic = baseRule.rate;
  let promotion: PromotionRule | null = null;
  for (const candidate of eligible) {
    if (compareRates(candidate.rate, automatic) < 0) {
      automatic = candidate.rate;
      promotion = candidate;
    }
  }
  const explanation = [
    baseSource === "corridor"
      ? `The ${input.fromCountry} → ${input.toCountry} corridor rate ${formatPercent(baseRule.rate)}% replaces the default for this direction only.`
      : `The approved default rate is ${formatPercent(baseRule.rate)}%. No corridor rate replaces it for ${input.fromCountry} → ${input.toCountry}.`,
  ];
  if (promotion) {
    explanation.push(
      `Promotion “${promotion.title}” sets a final rate of ${formatPercent(promotion.rate)}%, which is lower, so the automatic rate is ${formatPercent(automatic)}%.`,
    );
  } else if (eligible.length > 0) {
    explanation.push("A promotion is eligible, but it is not lower than the rate already selected, so the rate stays unchanged.");
  } else {
    explanation.push("No promotion is active for this direction at the chosen time.");
  }
  let charged = automatic;
  let offer: PricedQuote["offer"] = null;
  if (input.chosenGrant) {
    if (compareRates(input.chosenGrant.rate, automatic) < 0) {
      charged = input.chosenGrant.rate;
      offer = {
        ruleId: input.chosenGrant.id,
        percent: formatPercent(input.chosenGrant.rate),
        applied: true,
        reason: "The main agent chose this authorized lower rate.",
      };
      explanation.push(`The authorized agent rate ${formatPercent(charged)}% is lower than the automatic rate, so it is the charged rate.`);
    } else {
      offer = {
        ruleId: input.chosenGrant.id,
        percent: formatPercent(input.chosenGrant.rate),
        applied: false,
        reason: "The chosen rate is not lower than the automatic rate, so the automatic rate stands.",
      };
      explanation.push(offer.reason);
    }
  } else {
    explanation.push("No agent discount was chosen, so the automatic rate is charged.");
  }
  const fee = feeMinor(input.principalMinor, charged);
  explanation.push(
    `The fee is principal × ${formatPercent(charged)}%, rounded once half-up to the minor unit. The sender pays principal plus that fee.`,
  );
  return {
    status: "priced",
    currencyCode: input.currencyCode,
    principalMinor: input.principalMinor.toString(),
    feeMinor: fee.toString(),
    totalMinor: (input.principalMinor + fee).toString(),
    base: { source: baseSource, ruleId: baseRule.id, percent: formatPercent(baseRule.rate) },
    promotion: promotion ? { ruleId: promotion.id, title: promotion.title, percent: formatPercent(promotion.rate) } : null,
    automaticPercent: formatPercent(automatic),
    offer,
    chargedPercent: formatPercent(charged),
    explanation,
  };
}

function rejectGrant(input: QuoteInput): FeeQuote | null {
  const grant = input.chosenGrant;
  if (!grant || grant.id !== input.chosenGrantId) {
    return { status: "rejected", reason: "unknown_grant", explanation: ["That agent discount is not an approved grant."] };
  }
  if (!grant.published) {
    return { status: "rejected", reason: "not_published", explanation: ["That agent discount is still a draft."] };
  }
  if (grant.mainAgentId !== input.mainAgentId) {
    return { status: "rejected", reason: "unauthorized_agent", explanation: ["This grant belongs to a different main agent."] };
  }
  if (grant.fromCountry !== input.fromCountry || grant.toCountry !== input.toCountry) {
    return { status: "rejected", reason: "wrong_corridor", explanation: ["This grant is for a different direction."] };
  }
  if (grant.currencyCode !== input.currencyCode) {
    return { status: "rejected", reason: "wrong_currency", explanation: ["The principal currency is not the grant currency. The threshold is not converted."] };
  }
  if (!inWindow(input.at, grant.startsAt, grant.endsAt)) {
    return { status: "rejected", reason: "outside_period", explanation: ["The chosen time is outside the grant period. The start is included and the end is excluded."] };
  }
  if (input.principalMinor <= grant.thresholdMinor) {
    return {
      status: "rejected",
      reason: "below_threshold",
      explanation: ["The principal is not greater than the grant threshold. An equal principal does not qualify."],
    };
  }
  if (input.selector === "operator" && !grant.allowDelegation) {
    return {
      status: "rejected",
      reason: "delegation_required",
      explanation: ["Operators may select this discount only when the grant permits delegation."],
    };
  }
  return null;
}

function coversCorridor(promotion: PromotionRule, fromCountry: string, toCountry: string): boolean {
  if (promotion.allCorridors) {
    return true;
  }
  return promotion.corridors.some((corridor) => corridor.fromCountry === fromCountry && corridor.toCountry === toCountry);
}

function inWindow(at: Date, startsAt: Date, endsAt: Date): boolean {
  return at >= startsAt && at < endsAt;
}

function gcd(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b !== 0) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a;
}

function zoneOffset(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(
    Number(value.year),
    Number(value.month) - 1,
    Number(value.day),
    Number(value.hour) % 24,
    Number(value.minute),
    Number(value.second),
  );
  return asUtc - utcMs;
}
