import assert from "node:assert/strict";
import test from "node:test";
import { allocateCommission, commissionPlanError, earnOnPayout, sendingSubAgentShare, type CommissionLine, type CommissionPlan } from "./commissions";

const example: CommissionPlan = {
  platformBps: 3000,
  poolBps: 7000,
  sendingSubAgentBps: 2000,
  payingAgentBps: 1000,
};

function money(major: string): bigint {
  const [whole = "0", fraction = ""] = major.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function major(minor: bigint): string {
  const whole = minor / 100n;
  const fraction = (minor % 100n).toString().padStart(2, "0");
  return `${whole}.${fraction}`;
}

test("a branch commission replaces the plan share and stops at the paying-agent share", () => {
  assert.equal(sendingSubAgentShare(example, null).sendingSubAgentBps, 2000);
  assert.equal(sendingSubAgentShare(example, 0).sendingSubAgentBps, 0);
  assert.equal(sendingSubAgentShare(example, 1500).sendingSubAgentBps, 1500);
  assert.equal(sendingSubAgentShare(example, 9500).sendingSubAgentBps, 9000);
  const shares = allocateCommission(money("48"), sendingSubAgentShare(example, 0));
  assert.equal(major(shares.sendingSubAgentMinor), "0.00");
  assert.equal(major(shares.payingAgentMinor), "3.36");
  const total = shares.platformMinor + shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor;
  assert.equal(total, money("48"));
});

test("the example plan splits a USD 48 fee exactly", () => {
  const shares = allocateCommission(money("48"), example);
  assert.equal(major(shares.platformMinor), "14.40");
  assert.equal(major(shares.sendingSubAgentMinor), "6.72");
  assert.equal(major(shares.payingAgentMinor), "3.36");
  assert.equal(major(shares.sendingMainAgentMinor), "23.52");
  const total = shares.platformMinor + shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor;
  assert.equal(total, money("48"));
  const pool = shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor;
  assert.equal(pool, money("33.60"));
});

test("a 4 percent fee on USD 1200 is the amount that plan splits", () => {
  const principal = money("1200");
  const fee = principal * 4n / 100n;
  assert.equal(major(fee), "48.00");
  assert.equal(major(principal + fee), "1248.00");
  const shares = allocateCommission(fee, example);
  assert.equal(
    shares.platformMinor + shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor,
    fee,
  );
});

test("allocations cannot exceed the pool", () => {
  assert.equal(commissionPlanError({ ...example, sendingSubAgentBps: 9000, payingAgentBps: 2000 }), "pool_overflow");
  assert.equal(commissionPlanError({ ...example, platformBps: 4000, poolBps: 7000 }), "fee_pool");
  assert.equal(commissionPlanError(example), null);
});

test("rounding remainders still add up to the fee", () => {
  const shares = allocateCommission(1n, example);
  const total = shares.platformMinor + shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor;
  assert.equal(total, 1n);
  assert.equal(shares.sendingSubAgentMinor + shares.payingAgentMinor + shares.sendingMainAgentMinor, total - shares.platformMinor);
  assert.equal(shares.payingAgentMinor >= 0n, true);
});

test("the paying-agent share is not earned before payout and is posted once", () => {
  const shares = allocateCommission(money("48"), example);
  const lines: CommissionLine[] = [
    { role: "PLATFORM", amountMinor: shares.platformMinor, status: "EXPECTED", subAgentId: null },
    { role: "SENDING_MAIN_AGENT", amountMinor: shares.sendingMainAgentMinor, status: "EXPECTED", subAgentId: null },
    { role: "SENDING_SUB_AGENT", amountMinor: shares.sendingSubAgentMinor, status: "EXPECTED", subAgentId: "branch-send" },
    { role: "PAYING_AGENT", amountMinor: shares.payingAgentMinor, status: "EXPECTED", subAgentId: null },
  ];
  const before = earnOnPayout(lines, { paid: false, payingSubAgentId: "branch-pay" });
  assert.equal(before.posted, 0);
  assert.equal(before.lines.find((line) => line.role === "PAYING_AGENT")?.status, "EXPECTED");
  assert.equal(before.lines.find((line) => line.role === "PAYING_AGENT")?.subAgentId, null);

  const earned = earnOnPayout(lines, { paid: true, payingSubAgentId: "branch-pay" });
  assert.equal(earned.posted, 4);
  const paying = earned.lines.find((line) => line.role === "PAYING_AGENT");
  assert.equal(paying?.status, "EARNED");
  assert.equal(paying?.subAgentId, "branch-pay");
  assert.equal(major(paying?.amountMinor ?? 0n), "3.36");

  const again = earnOnPayout(earned.lines, { paid: true, payingSubAgentId: "branch-pay" });
  assert.equal(again.posted, 0);
  assert.equal(again.lines.filter((line) => line.role === "PAYING_AGENT").length, 1);
  assert.equal(major(again.lines.find((line) => line.role === "PAYING_AGENT")?.amountMinor ?? 0n), "3.36");
});
