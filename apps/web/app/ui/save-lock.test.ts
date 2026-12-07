import assert from "node:assert/strict";
import test from "node:test";
import { beginSave, endSave, saveControl } from "./save-lock";

test("a second save is ignored until the first finishes", () => {
  const lock = { held: false };
  assert.equal(beginSave(lock), true);
  assert.equal(beginSave(lock), false);
  endSave(lock);
  assert.equal(beginSave(lock), true);
});

test("only the save in progress shows the progress control", () => {
  const active = saveControl(true, true);
  assert.equal(active.className, "is-pending");
  assert.equal(active.disabled, true);
  assert.equal(active["aria-busy"], true);

  const waiting = saveControl(false, true);
  assert.equal(waiting.className, undefined);
  assert.equal(waiting.disabled, true);
  assert.equal(waiting["aria-busy"], undefined);

  const idle = saveControl(false, false);
  assert.equal(idle.disabled, false);
});
