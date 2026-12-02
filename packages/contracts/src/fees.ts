import { z } from "zod";

const country = z.string().trim().toUpperCase().length(2).regex(/^[A-Z]{2}$/);
const currency = z.string().trim().toUpperCase().length(3).regex(/^[A-Z]{3}$/);
const percent = z.string().trim().regex(/^\d+(\.\d{1,4})?$/);
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/);
const zone = z.string().trim().min(1).max(64);

export const feePercentSchema = z.object({
  percent,
}).strict();

export const feeCorridorSchema = z.object({
  fromCountry: country,
  toCountry: country,
  percent,
}).strict();

export const feePromotionSchema = z.object({
  title: z.string().trim().min(1).max(80),
  percent,
  allCorridors: z.boolean(),
  corridors: z.array(z.object({ fromCountry: country, toCountry: country }).strict()).max(20),
  timezone: zone,
  startsLocal: localTime,
  endsLocal: localTime,
}).strict();

export const feeGrantSchema = z.object({
  mainAgentId: z.uuid(),
  fromCountry: country,
  toCountry: country,
  currencyCode: currency,
  thresholdMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  percent,
  timezone: zone,
  startsLocal: localTime,
  endsLocal: localTime,
  allowDelegation: z.boolean(),
}).strict();

export const feePreviewSchema = z.object({
  fromCountry: country,
  toCountry: country,
  currencyCode: currency,
  principalMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  mainAgentId: z.uuid(),
  atLocal: localTime,
  timezone: zone,
  selector: z.enum(["preview", "main-agent", "operator"]),
  chosenGrantId: z.uuid().nullable(),
}).strict();
