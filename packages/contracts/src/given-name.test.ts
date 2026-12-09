import assert from "node:assert/strict";
import test from "node:test";
import {
  compareGivenNames,
  givenNameSaveAllowed,
  normalizeGivenName,
  reopenGivenName,
  retainConfirmedGivenName,
  verbatimGivenName,
} from "./given-name";

test("MARIAM and MARIAN are a one-letter mismatch and the printed spelling is kept", () => {
  const review = compareGivenNames("MARIAM", "MARIAN", { mrzPresent: true, incomplete: false, ambiguous: false });
  assert.equal(review.printed, "MARIAM");
  assert.equal(review.machine, "MARIAN");
  assert.equal(review.needsReview, true);
  assert.equal(review.reason, "mismatch");
  assert.equal(normalizeGivenName("MARIAM") === normalizeGivenName("MARIAN"), false);
});

test("MARY ANN stays two given names and is not split or reordered", () => {
  assert.equal(verbatimGivenName("  MARY   ANN "), "MARY ANN");
  const review = compareGivenNames("MARY ANN", "MARY ANN", { mrzPresent: true, incomplete: false, ambiguous: false });
  assert.equal(review.printed, "MARY ANN");
  assert.equal(review.needsReview, false);
  assert.equal(review.reason, null);
});

test("JOSÉ keeps the printed accent when the machine line has JOSE", () => {
  const review = compareGivenNames("José", "JOSE", { mrzPresent: true, incomplete: false, ambiguous: false });
  assert.equal(review.printed, "José");
  assert.equal(review.machine, "JOSE");
  assert.equal(review.needsReview, false);
  assert.equal(normalizeGivenName("José"), "JOSE");
});

test("a blurry or unreadable given name is null and is not filled from the machine line", () => {
  assert.equal(verbatimGivenName(null), null);
  assert.equal(verbatimGivenName("   "), null);
  assert.equal(verbatimGivenName("MAR1AM"), null);
  const review = compareGivenNames(null, "MARIAM", { mrzPresent: true, incomplete: false, ambiguous: false });
  assert.equal(review.printed, null);
  assert.equal(review.needsReview, true);
  assert.equal(review.reason, "unreadable");
});

test("an incomplete machine line or an ambiguous split still shows the printed name and needs review", () => {
  const incomplete = compareGivenNames("MARY-ANN", null, { mrzPresent: true, incomplete: true, ambiguous: false });
  assert.equal(incomplete.printed, "MARY-ANN");
  assert.equal(incomplete.needsReview, true);
  assert.equal(incomplete.reason, "incomplete");
  const split = compareGivenNames("MARY ANN", "MARY ANN", { mrzPresent: true, incomplete: false, ambiguous: true });
  assert.equal(split.printed, "MARY ANN");
  assert.equal(split.reason, "ambiguous_split");
});

test("hyphens and apostrophes stay in the printed name", () => {
  assert.equal(verbatimGivenName("Mary-Ann"), "Mary-Ann");
  assert.equal(verbatimGivenName("O'Brien"), "O'Brien");
  assert.equal(normalizeGivenName("Mary-Ann"), "MARY ANN");
  assert.equal(normalizeGivenName("O'Brien"), "OBRIEN");
});

test("a corrected name is kept when a later reading arrives", () => {
  assert.equal(retainConfirmedGivenName({ current: "MARIAM", edited: true, incoming: "MARIAN" }), "MARIAM");
  assert.equal(retainConfirmedGivenName({ current: "", edited: false, incoming: "MARY ANN" }), "MARY ANN");
});

test("the saved spelling is what reopen shows", () => {
  assert.equal(reopenGivenName("José", "JOSE"), "José");
  assert.equal(reopenGivenName("  MARIAM  ", "MARIAN"), "MARIAM");
  assert.equal(reopenGivenName(null, "MARY ANN"), "MARY ANN");
});

test("a mismatch cannot be saved until it is confirmed or the name is corrected", () => {
  assert.equal(givenNameSaveAllowed({ firstName: "MARIAM", needsReview: true, confirmed: false }), false);
  assert.equal(givenNameSaveAllowed({ firstName: "MARIAM", needsReview: true, confirmed: true }), true);
  assert.equal(givenNameSaveAllowed({ firstName: "MARY ANN", needsReview: false, confirmed: false }), true);
  assert.equal(givenNameSaveAllowed({ firstName: "   ", needsReview: false, confirmed: true }), false);
});
