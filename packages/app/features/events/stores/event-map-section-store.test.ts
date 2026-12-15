import { test } from "node:test";
import assert from "node:assert/strict";
import { createEventMapSectionStore } from "./event-map-section-store.ts";

test("each event map card tracks its own directions hand-off", () => {
  const first = createEventMapSectionStore();
  const second = createEventMapSectionStore();
  first.getState().setIsOpeningDirections(true);
  assert.equal(first.getState().isOpeningDirections, true);
  assert.equal(second.getState().isOpeningDirections, false);
});
