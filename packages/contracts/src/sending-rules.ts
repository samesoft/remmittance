import { z } from "zod";

const country = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const currency = z.string().trim().toUpperCase().length(3).regex(/^[A-Z]{3}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ruleMode = z.enum(["INHERIT", "SET_AMOUNT", "NO_THRESHOLD"]);
const limitMode = z.enum(["NONE", "SET_AMOUNT"]);
const limitAction = z.enum(["CONTINUE", "REQUIRE_APPROVAL", "BLOCK_AT_COUNTER"]);
const excessAction = z.enum(["REQUIRE_APPROVAL", "BLOCK_AT_COUNTER"]);

export const excessBandSchema = z.object({
  fromExclusiveMinor: z.number().int().nonnegative(),
  toInclusiveMinor: z.number().int().positive().nullable(),
  action: excessAction,
}).strict();

export function excessBandsCover(bands: Array<z.infer<typeof excessBandSchema>>): boolean {
  if (bands.length === 0) {
    return false;
  }
  const sorted = [...bands].sort((left, right) => left.fromExclusiveMinor - right.fromExclusiveMinor);
  if (sorted[0]?.fromExclusiveMinor !== 0 || sorted[sorted.length - 1]?.toInclusiveMinor !== null) {
    return false;
  }
  for (let index = 0; index < sorted.length; index += 1) {
    const band = sorted[index];
    const previous = sorted[index - 1];
    if (!band) {
      return false;
    }
    if (band.toInclusiveMinor !== null && band.toInclusiveMinor <= band.fromExclusiveMinor) {
      return false;
    }
    if (index < sorted.length - 1 && band.toInclusiveMinor === null) {
      return false;
    }
    if (previous && band.fromExclusiveMinor !== previous.toInclusiveMinor) {
      return false;
    }
  }
  return true;
}

export const sendingRuleDraftSchema = z.object({
  mainAgentId: z.string().uuid().optional(),
  scopeCountry: country,
  scopeRegion: z.string().trim().min(1).max(80).nullable(),
  singleMode: ruleMode,
  singleAmountMinor: z.number().int().positive().nullable(),
  monthlyMode: ruleMode,
  monthlyAmountMinor: z.number().int().positive().nullable(),
  currencyCode: z.string().trim().toUpperCase().pipe(z.literal("USD")),
  timezone: z.string().trim().min(1).max(64),
  effectiveOn: day,
  exactLimitAction: limitAction.default("CONTINUE"),
  excessPolicy: z.enum(["REVIEW_ANY_EXCESS", "BLOCK_ANY_EXCESS", "BANDS"]).default("REVIEW_ANY_EXCESS"),
  bands: z.array(excessBandSchema).max(12).default([]),
}).strict().superRefine((input, context) => {
  if (input.excessPolicy === "BANDS" && !excessBandsCover(input.bands)) {
    context.addIssue({ code: "custom", path: ["bands"], message: "bands" });
  }
  if (input.excessPolicy !== "BANDS" && input.bands.length > 0) {
    context.addIssue({ code: "custom", path: ["bands"], message: "bands" });
  }
});

export const customerLimitDraftSchema = z.object({
  singleMode: limitMode,
  singleAmountMinor: z.number().int().positive().nullable(),
  monthlyMode: limitMode,
  monthlyAmountMinor: z.number().int().positive().nullable(),
  reason: z.string().trim().min(1).max(200),
  effectiveOn: day,
  expiresOn: day.nullable(),
}).strict();

export const purposeLabelSchema = z.object({
  label: z.string().trim().min(1).max(80),
}).strict();

export const transferPurposeSchema = z.object({
  code: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,40}$/),
  explanation: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();
