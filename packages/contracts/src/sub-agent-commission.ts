import { z } from "zod";

const percentPattern = /^\d{1,3}(\.\d{1,2})?$/;

export const subAgentCommissionCeilingSchema = z
  .object({
    countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/),
    percent: z.string().trim().regex(percentPattern),
  })
  .strict();

export const subAgentCommissionAssignmentSchema = z
  .object({
    percent: z.string().trim().regex(percentPattern),
  })
  .strict();

/** Whole percent points plus two decimal places, as basis points. 25.5 is 2550. Above 100 is refused. */
export function commissionPercentBps(input: string): number | null {
  const trimmed = input.trim();
  if (!percentPattern.test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bps <= 10000 ? bps : null;
}

export function formatCommissionPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const fraction = (bps % 100).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** A main agent may give a percent equal to the country maximum. A higher percent is refused. */
export function commissionWithinCeiling(assignedBps: number, ceilingBps: number): boolean {
  return (
    Number.isInteger(assignedBps) &&
    Number.isInteger(ceilingBps) &&
    assignedBps >= 0 &&
    assignedBps <= 10000 &&
    ceilingBps >= 0 &&
    ceilingBps <= 10000 &&
    assignedBps <= ceilingBps
  );
}

export type SubAgentCommissionCeilingInput = z.infer<typeof subAgentCommissionCeilingSchema>;
export type SubAgentCommissionAssignmentInput = z.infer<typeof subAgentCommissionAssignmentSchema>;
