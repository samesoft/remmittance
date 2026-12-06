import assert from "node:assert/strict";
import test from "node:test";
import { emptyCounterTransfer, sendPageTransferDecision, type CounterTransfer } from "./counter-transfer";

function stored(patch: Partial<CounterTransfer> = {}): CounterTransfer {
  return {
    ...emptyCounterTransfer(),
    sender: {
      customerId: "sender",
      givenName: "Sahra",
      familyName: "Wahelie",
      mobile: "+254700000000",
      awaiting: false,
    },
    receiver: {
      customerId: "receiver",
      givenName: "Abdiaziz",
      familyName: "Wahelie",
      mobile: "+254711111111",
      awaiting: false,
    },
    ...patch,
  };
}

test("refreshing send money drops the saved sender and receiver", () => {
  const decision = sendPageTransferDecision({
    navigationType: "reload",
    navigationStamp: "10",
    seenStamp: null,
    stored: stored(),
  });
  assert.equal(decision.clear, true);
  assert.equal(decision.value.sender, null);
  assert.equal(decision.value.receiver, null);
  assert.equal(decision.seenStamp, "10");
});

test("a second mount in the same reloaded document keeps a new selection", () => {
  const decision = sendPageTransferDecision({
    navigationType: "reload",
    navigationStamp: "10",
    seenStamp: "10",
    stored: stored(),
  });
  assert.equal(decision.clear, false);
  assert.equal(decision.value.sender?.givenName, "Sahra");
});

test("returning from registration survives the reload", () => {
  const decision = sendPageTransferDecision({
    navigationType: "reload",
    navigationStamp: "10",
    seenStamp: null,
    stored: stored({ pendingIntakeId: "intake-1", pendingSlot: "sender" }),
  });
  assert.equal(decision.clear, false);
  assert.equal(decision.value.pendingIntakeId, "intake-1");
  assert.equal(decision.value.sender?.givenName, "Sahra");
});

test("opening send money without a reload keeps the unfinished form", () => {
  const decision = sendPageTransferDecision({
    navigationType: "navigate",
    navigationStamp: "4",
    seenStamp: null,
    stored: stored(),
  });
  assert.equal(decision.clear, false);
  assert.equal(decision.value.receiver?.givenName, "Abdiaziz");
});
