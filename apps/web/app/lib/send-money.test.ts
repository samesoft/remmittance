import assert from "node:assert/strict";
import test from "node:test";
import { emptyCounterTransfer, type CounterParty } from "./counter-transfer";
import {
  applyReceiver,
  applySender,
  canReviewTransfer,
  classifyWorkplace,
  clearTransferParties,
  maskMobile,
  setupBanner,
  transferOutcomeLabel,
} from "./send-money";

const maria: CounterParty = {
  customerId: "10000000-0000-4000-8000-000000000001",
  givenName: "Maria",
  familyName: "Hassan",
  mobile: "+254700002148",
  awaiting: false,
};
const amina: CounterParty = {
  customerId: "10000000-0000-4000-8000-000000000002",
  givenName: "Amina",
  familyName: "Yusuf",
  mobile: "+254700009082",
  awaiting: false,
};

test("choosing another sender drops the previous receiver and quote", () => {
  const current = {
    ...emptyCounterTransfer(),
    sender: maria,
    receiver: amina,
    amount: "40",
    purposeCode: "FAMILY_SUPPORT",
    explanation: "school",
  };
  const next = applySender(current, {
    ...maria,
    customerId: "10000000-0000-4000-8000-000000000003",
    givenName: "Nora",
  });
  assert.equal(next.sender?.givenName, "Nora");
  assert.equal(next.receiver, null);
  assert.equal(next.amount, "");
  assert.equal(next.purposeCode, "");
  assert.equal(next.explanation, "");
});

test("changing the receiver drops the previous quote", () => {
  const next = applyReceiver({ ...emptyCounterTransfer(), sender: maria, receiver: amina, amount: "15" }, null);
  assert.equal(next.sender?.customerId, maria.customerId);
  assert.equal(next.receiver, null);
  assert.equal(next.amount, "");
});

test("clearing the sender removes both parties", () => {
  const next = clearTransferParties({ ...emptyCounterTransfer(), sender: maria, receiver: amina, amount: "10" });
  assert.equal(next.sender, null);
  assert.equal(next.receiver, null);
});

test("workplace setup distinguishes a failed load from missing configuration", () => {
  assert.equal(classifyWorkplace({ ok: false }).status, "error");
  const missing = classifyWorkplace({ ok: true, data: { currencyCode: null, currencyExponent: null } });
  assert.equal(missing.status, "ready");
  if (missing.status === "ready") {
    assert.deepEqual(missing.missing, ["a sending currency"]);
    assert.equal(setupBanner(missing.missing), "Transfers unavailable: this workspace needs a sending currency.");
  }
  const currencyOnly = classifyWorkplace({ ok: true, data: { currencyCode: "USD", currencyExponent: 2 } });
  if (currencyOnly.status === "ready") {
    assert.deepEqual(currencyOnly.missing, []);
  }
  assert.equal(canReviewTransfer(missing), false);
  assert.equal(canReviewTransfer(currencyOnly), true);
});

test("a mobile is shown by its ending digits", () => {
  assert.equal(maskMobile("+254700009082"), "Mobile ending 9082");
  assert.equal(maskMobile(null), "No mobile on file");
});

test("a compliance hold is not described as sent", () => {
  assert.equal(transferOutcomeLabel("PENDING_COMPLIANCE"), "Pending compliance review");
  assert.equal(transferOutcomeLabel("PAID"), "Sent");
  assert.equal(transferOutcomeLabel("PENDING_COMPLIANCE") === "Sent", false);
});
