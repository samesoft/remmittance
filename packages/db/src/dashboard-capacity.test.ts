import assert from "node:assert/strict";
import test from "node:test";
import { branchSpendable, mainSpendable, operatorSpendable, type Capacity } from "./dashboard";

test("shared funding is the lesser room and is not a second pool", () => {
  const main = mainSpendable({ status: "ACTIVE", deactivated: false, mainAvailableMinor: 3000n });
  assert.equal(main.amountMinor, "3000");
  assert.equal(main.limitingReason, "main_funding");
  const branch = branchSpendable({
    main,
    status: "ACTIVE",
    deactivated: false,
    capMinor: 8000n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  const sibling = branchSpendable({
    main,
    status: "ACTIVE",
    deactivated: false,
    capMinor: 8000n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.equal(branch.amountMinor, "3000");
  assert.equal(branch.limitingReason, "main_funding");
  assert.equal(sibling.amountMinor, "3000");
  assert.equal(main.amountMinor, "3000");
  const operator = operatorSpendable({
    assignedHere: true,
    accessStatus: "ACTIVE",
    userDisabled: false,
    membershipDeactivated: false,
    branch,
    capMinor: 500n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.equal(operator.amountMinor, "500");
  assert.equal(operator.state, "available");
  assert.equal(operator.limitingReason, "operator_headroom");
  assert.equal(operator.basis, "total_debit");
  assert.equal(operator.complianceIncluded, false);
});

test("missing caps, zero caps, and closed scopes stay distinct", () => {
  const main = mainSpendable({ status: "ACTIVE", deactivated: false, mainAvailableMinor: 3000n });
  const missing = branchSpendable({
    main,
    status: "ACTIVE",
    deactivated: false,
    capMinor: null,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.deepEqual(capacityCore(missing), { state: "not_configured", amountMinor: null, limitingReason: "not_configured" });
  const zeroCap = branchSpendable({
    main,
    status: "ACTIVE",
    deactivated: false,
    capMinor: 0n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.deepEqual(capacityCore(zeroCap), { state: "zero", amountMinor: "0", limitingReason: "zero_cap" });
  const suspended = branchSpendable({
    main,
    status: "SUSPENDED",
    deactivated: true,
    capMinor: 8000n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.deepEqual(capacityCore(suspended), { state: "suspended", amountMinor: null, limitingReason: "suspended" });
  const disabled = operatorSpendable({
    assignedHere: true,
    accessStatus: "DISABLED",
    userDisabled: false,
    membershipDeactivated: true,
    branch: branchSpendable({
      main,
      status: "ACTIVE",
      deactivated: false,
      capMinor: 8000n,
      usageMinor: 0n,
      holdsMinor: 0n,
    }),
    capMinor: 500n,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.deepEqual(capacityCore(disabled), { state: "disabled", amountMinor: null, limitingReason: "disabled" });
  const transferred = operatorSpendable({
    assignedHere: false,
    accessStatus: "ACTIVE",
    userDisabled: false,
    membershipDeactivated: false,
    branch: main,
    capMinor: null,
    usageMinor: 0n,
    holdsMinor: 0n,
  });
  assert.deepEqual(capacityCore(transferred), { state: "inactive", amountMinor: null, limitingReason: "transferred" });
});

function capacityCore(capacity: Capacity): Pick<Capacity, "state" | "amountMinor" | "limitingReason"> {
  return {
    state: capacity.state,
    amountMinor: capacity.amountMinor,
    limitingReason: capacity.limitingReason,
  };
}
