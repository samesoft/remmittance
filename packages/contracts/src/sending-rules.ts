import { z } from "zod";

const country = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const currency = z.string().trim().toUpperCase().length(3).regex(/^[A-Z]{3}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ruleMode = z.enum(["INHERIT", "SET_AMOUNT", "NO_THRESHOLD"]);
const limitMode = z.enum(["NONE", "SET_AMOUNT"]);

export const sendingRuleDraftSchema = z.object({
  mainAgentId: z.string().uuid(),
  scopeCountry: country,
  scopeRegion: z.string().trim().min(1).max(80).nullable(),
  singleMode: ruleMode,
  singleAmountMinor: z.number().int().positive().nullable(),
  monthlyMode: ruleMode,
  monthlyAmountMinor: z.number().int().positive().nullable(),
  currencyCode: currency,
  timezone: z.string().trim().min(1).max(64),
  effectiveOn: day,
}).strict();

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
