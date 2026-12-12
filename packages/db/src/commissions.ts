export type CommissionPlan = {
  platformBps: number;
  poolBps: number;
  sendingSubAgentBps: number;
  payingAgentBps: number;
};

export type CommissionShares = {
  platformMinor: bigint;
  sendingSubAgentMinor: bigint;
  payingAgentMinor: bigint;
  sendingMainAgentMinor: bigint;
};

export type CommissionLine = {
  role: "PLATFORM" | "SENDING_MAIN_AGENT" | "SENDING_SUB_AGENT" | "PAYING_AGENT";
  amountMinor: bigint;
  status: "EXPECTED" | "EARNED" | "SETTLED";
  subAgentId: string | null;
};

export const quoteTtlMs = 15 * 60 * 1000;

export function percentToBps(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bps <= 10000 ? bps : null;
}

export function commissionPlanError(plan: CommissionPlan): string | null {
  const values = [plan.platformBps, plan.poolBps, plan.sendingSubAgentBps, plan.payingAgentBps];
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 10000)) {
    return "percent";
  }
  if (plan.platformBps + plan.poolBps !== 10000) {
    return "fee_pool";
  }
  if (plan.sendingSubAgentBps + plan.payingAgentBps > 10000) {
    return "pool_overflow";
  }
  return null;
}

/** The branch assignment replaces the plan's sending sub-agent share. It cannot take the paying agent's share. */
export function sendingSubAgentShare(plan: CommissionPlan, assignedBps: number | null): CommissionPlan {
  if (assignedBps === null) {
    return plan;
  }
  const room = 10000 - plan.payingAgentBps;
  const sendingSubAgentBps = Math.max(0, Math.min(assignedBps, room));
  return { ...plan, sendingSubAgentBps };
}

export function allocateCommission(feeMinor: bigint, plan: CommissionPlan): CommissionShares {
  if (feeMinor < 0n || commissionPlanError(plan)) {
    throw new Error("commission");
  }
  const [platformMinor, poolMinor] = splitExact(feeMinor, [plan.platformBps, plan.poolBps]);
  const mainBps = 10000 - plan.sendingSubAgentBps - plan.payingAgentBps;
  const [sendingSubAgentMinor, payingAgentMinor, sendingMainAgentMinor] = splitExact(poolMinor ?? 0n, [
    plan.sendingSubAgentBps,
    plan.payingAgentBps,
    mainBps,
  ]);
  return {
    platformMinor: platformMinor ?? 0n,
    sendingSubAgentMinor: sendingSubAgentMinor ?? 0n,
    payingAgentMinor: payingAgentMinor ?? 0n,
    sendingMainAgentMinor: sendingMainAgentMinor ?? 0n,
  };
}

export function earnOnPayout(
  lines: CommissionLine[],
  input: { paid: boolean; payingSubAgentId: string | null },
): { lines: CommissionLine[]; posted: number } {
  if (!input.paid || !input.payingSubAgentId) {
    return { lines, posted: 0 };
  }
  let posted = 0;
  const next = lines.map((line) => {
    if (line.status !== "EXPECTED") {
      return line;
    }
    if (line.role === "PAYING_AGENT") {
      posted += 1;
      return { ...line, status: "EARNED" as const, subAgentId: input.payingSubAgentId };
    }
    posted += 1;
    return { ...line, status: "EARNED" as const };
  });
  return { lines: next, posted };
}

function splitExact(total: bigint, weights: number[]): bigint[] {
  const parts = weights.map((weight) => {
    const product = total * BigInt(weight);
    return { floor: product / 10000n, remainder: product % 10000n };
  });
  const amounts = parts.map((part) => part.floor);
  let left = total - amounts.reduce((sum, amount) => sum + amount, 0n);
  const order = parts
    .map((part, index) => ({ index, remainder: part.remainder }))
    .sort((leftPart, rightPart) => {
      if (leftPart.remainder === rightPart.remainder) {
        return leftPart.index - rightPart.index;
      }
      return leftPart.remainder > rightPart.remainder ? -1 : 1;
    });
  for (const item of order) {
    if (left <= 0n) {
      break;
    }
    const current = amounts[item.index] ?? 0n;
    amounts[item.index] = current + 1n;
    left -= 1n;
  }
  return amounts;
}
