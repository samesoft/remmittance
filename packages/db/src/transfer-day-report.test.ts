import assert from "node:assert/strict";
import test from "node:test";
import { dayLabel, dayReportTotals, isUnpaidSend, partyLabel, type DayReportRow } from "./transfer-day-report";

function row(currencyCode: string, principal: string, fee: string, total: string): DayReportRow {
  return {
    id: "transfer",
    transferReference: "RM-1",
    sentAt: "2026-12-07T06:00:00.000Z",
    senderName: "Sahra Wahelie",
    receiverName: "Abdiaziz Wahelie",
    destinationCountry: "KE",
    destinationCountryName: "Kenya",
    destinationCity: "Nairobi",
    purposeLabel: "Family support",
    sourceAmountMinor: principal,
    feeMinor: fee,
    totalMinor: total,
    currencyCode,
    status: "PAYOUT_PENDING",
  };
}

test("unpaid today keeps a waiting send and a compliance hold", () => {
  assert.equal(isUnpaidSend("PAYOUT_PENDING"), true);
  assert.equal(isUnpaidSend("PENDING_COMPLIANCE"), true);
  assert.equal(isUnpaidSend("PAID"), false);
  assert.equal(isUnpaidSend("FUNDED"), false);
  assert.equal(isUnpaidSend("FAILED"), false);
  assert.equal(isUnpaidSend("CANCELLED"), false);
});

test("a blank frozen name stays unnamed", () => {
  assert.equal(partyLabel("  "), "Name unavailable");
  assert.equal(partyLabel("Sahra Wahelie"), "Sahra Wahelie");
});

test("today's totals add principal, fee, and amount due in one currency", () => {
  const totals = dayReportTotals(
    [row("USD", "10000", "500", "10500"), row("USD", "2000", "100", "2100")],
    "USD",
  );
  assert.deepEqual(totals, {
    count: 2,
    principalMinor: "12000",
    feeMinor: "600",
    totalMinor: "12600",
    currencyCode: "USD",
  });
});

test("an empty day in a known currency is a zero total", () => {
  assert.deepEqual(dayReportTotals([], "USD"), {
    count: 0,
    principalMinor: "0",
    feeMinor: "0",
    totalMinor: "0",
    currencyCode: "USD",
  });
});

test("a cancelled transfer is listed in the rows and left out of the funds", () => {
  const cancelled = { ...row("USD", "20000", "1000", "21000"), id: "cancelled", status: "CANCELLED" };
  const totals = dayReportTotals([cancelled, row("USD", "20000", "1000", "21000")], "USD");
  assert.deepEqual(totals, {
    count: 1,
    principalMinor: "20000",
    feeMinor: "1000",
    totalMinor: "21000",
    currencyCode: "USD",
  });
});

test("a day with only cancelled transfers does not invent a deduction", () => {
  const cancelled = { ...row("USD", "20000", "1000", "21000"), status: "CANCELLED" };
  assert.deepEqual(dayReportTotals([cancelled], "USD"), {
    count: 0,
    principalMinor: "0",
    feeMinor: "0",
    totalMinor: "0",
    currencyCode: "USD",
  });
});

test("mixed currencies are not added together", () => {
  assert.equal(dayReportTotals([row("USD", "100", "0", "100"), row("KES", "100", "0", "100")], "USD"), null);
});

test("a missing currency does not invent a zero total", () => {
  assert.equal(dayReportTotals([], null), null);
});

test("the day label uses the tenant calendar", () => {
  const start = new Date("2026-12-06T21:00:00.000Z");
  assert.equal(dayLabel(start, "Africa/Nairobi"), "Monday, 7 December 2026");
});
