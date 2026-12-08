import assert from "node:assert/strict";
import test from "node:test";
import { sendUsaToKenya, walkthroughFlows } from "./send-usa-kenya";

test("the USA to Kenya counter send lists every action and its tables", () => {
  assert.equal(walkthroughFlows[0]?.id, "send-usa-kenya");
  assert.equal(sendUsaToKenya.actions.length, 15);
  for (const action of sendUsaToKenya.actions) {
    assert.ok(action.title.length > 0);
    assert.ok(action.effects.length > 0);
    for (const effect of action.effects) {
      assert.ok(effect.tables.length > 0);
      assert.ok(effect.detail.length > 0);
    }
  }
  const titles = sendUsaToKenya.actions.map((action) => action.title);
  assert.equal(new Set(titles).size, titles.length);
  assert.equal(titles.at(-1), "Show the sender receipt");
});
