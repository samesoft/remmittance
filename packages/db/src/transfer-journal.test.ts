import assert from "node:assert/strict";
import test from "node:test";
import { assembleJournal, journalDateRange, journalDayTotals, journalPeriodLabel, type JournalSourceLine } from "./transfer-journal";

function line(patch: Partial<JournalSourceLine> & Pick<JournalSourceLine, "entryId" | "account" | "debitMinor" | "creditMinor">): JournalSourceLine {
  return {
    postedAt: "2026-12-07T15:00:00.000Z",
    kind: "TRANSFER_DEBIT",
    transferId: "transfer",
    transferReference: "TRF-1",
    status: "PAYOUT_PENDING",
    senderName: "Sahra Wahelie",
    receiverName: "Abdiaziz Wahelie",
    destinationCountry: "KE",
    destinationCountryName: "Kenya",
    destinationCity: "Nairobi",
    purposeLabel: "Family support",
    sourceAmountMinor: "20000",
    feeMinor: "1000",
    totalMinor: "21000",
    currencyCode: "USD",
    agentName: "Idle LTM",
    ...patch,
  };
}

test("posted lines group into one entry and keep their order", () => {
  const [entry] = assembleJournal([
    line({ entryId: "entry-1", account: "CLEARING", debitMinor: "21000", creditMinor: "0" }),
    line({ entryId: "entry-1", account: "PREPAID", debitMinor: "0", creditMinor: "21000" }),
  ]);
  assert.ok(entry);
  assert.equal(entry.senderName, "Sahra Wahelie");
  assert.equal(entry.debitMinor, "21000");
  assert.equal(entry.creditMinor, "21000");
  assert.deepEqual(
    entry.lines.map((item) => item.account),
    ["CLEARING", "PREPAID"],
  );
});

test("a blank frozen name stays unnamed", () => {
  const [entry] = assembleJournal([
    line({ entryId: "entry-1", senderName: "  ", receiverName: null, account: "PREPAID", debitMinor: "0", creditMinor: "100" }),
  ]);
  assert.ok(entry);
  assert.equal(entry.senderName, "Name unavailable");
  assert.equal(entry.receiverName, "Name unavailable");
});

test("a reversal stays as its own entry and remains in the day's postings", () => {
  const entries = assembleJournal([
    line({ entryId: "capture", account: "CLEARING", debitMinor: "21000", creditMinor: "0" }),
    line({ entryId: "capture", account: "PREPAID", debitMinor: "0", creditMinor: "21000" }),
    line({ entryId: "reversal", kind: "REVERSAL", account: "PREPAID", debitMinor: "21000", creditMinor: "0" }),
    line({ entryId: "reversal", kind: "REVERSAL", account: "CLEARING", debitMinor: "0", creditMinor: "21000" }),
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["TRANSFER_DEBIT", "REVERSAL"],
  );
  assert.deepEqual(journalDayTotals(entries, "USD"), {
    count: 2,
    debitMinor: "42000",
    creditMinor: "42000",
    currencyCode: "USD",
    balanced: true,
  });
});

test("an empty day in a known currency is a zero posting", () => {
  assert.deepEqual(journalDayTotals([], "USD"), {
    count: 0,
    debitMinor: "0",
    creditMinor: "0",
    currencyCode: "USD",
    balanced: true,
  });
});

test("an unbalanced entry is reported as unbalanced", () => {
  const entries = assembleJournal([
    line({ entryId: "entry-1", account: "PREPAID", debitMinor: "100", creditMinor: "0" }),
  ]);
  assert.equal(journalDayTotals(entries, "USD")?.balanced, false);
  assert.equal(entries[0]?.debitMinor, "100");
  assert.equal(entries[0]?.creditMinor, "0");
});

test("mixed currencies are not added together", () => {
  const entries = assembleJournal([
    line({ entryId: "usd", currencyCode: "USD", account: "PREPAID", debitMinor: "0", creditMinor: "100" }),
    line({ entryId: "kes", currencyCode: "KES", account: "PREPAID", debitMinor: "0", creditMinor: "100" }),
  ]);
  assert.equal(journalDayTotals(entries, "USD"), null);
});

test("a missing currency does not invent a zero posting", () => {
  assert.equal(journalDayTotals([], null), null);
});

test("a journal range is both dates or neither", () => {
  assert.deepEqual(journalDateRange(undefined, undefined), { ok: true });
  assert.deepEqual(journalDateRange("2026-12-01", "2026-12-07"), { ok: true, from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(journalDateRange("2026-12-08", "2026-12-07"), { ok: false });
  assert.deepEqual(journalDateRange("2026-02-31", "2026-03-01"), { ok: false });
  assert.deepEqual(journalDateRange("2026-12-01", undefined), { ok: false });
});

test("a one-day period keeps a single label and a longer period names both days", () => {
  assert.equal(
    journalPeriodLabel("2026-12-07T00:00:00.000Z", "2026-12-08T00:00:00.000Z", "UTC"),
    "Monday, 7 December 2026",
  );
  assert.equal(
    journalPeriodLabel("2026-12-07T00:00:00.000Z", "2026-12-09T00:00:00.000Z", "UTC"),
    "Monday, 7 December 2026 to Tuesday, 8 December 2026",
  );
});
