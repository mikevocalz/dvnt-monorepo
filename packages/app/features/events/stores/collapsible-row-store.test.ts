import { test } from "node:test";
import assert from "node:assert/strict";
import { createCollapsibleRowStore } from "./collapsible-row-store.ts";

test("each collapsible row expands on its own and toggles back", () => {
  const dressCode = createCollapsibleRowStore();
  const lineup = createCollapsibleRowStore();
  dressCode.getState().toggle();
  assert.equal(dressCode.getState().expanded, true);
  assert.equal(lineup.getState().expanded, false);
  dressCode.getState().toggle();
  assert.equal(dressCode.getState().expanded, false);
});
