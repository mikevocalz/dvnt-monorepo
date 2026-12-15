import { test } from "node:test";
import assert from "node:assert/strict";
import { createLocationControlsStore } from "./location-controls-store.ts";

test("each LocationControls instance keeps its own confirm flag", () => {
  const a = createLocationControlsStore();
  const b = createLocationControlsStore();
  assert.equal(a.getState().confirm, false);
  a.getState().setConfirm(true);
  assert.equal(a.getState().confirm, true);
  assert.equal(b.getState().confirm, false);
  a.getState().reset();
  assert.equal(a.getState().confirm, false);
  b.getState().setConfirm(true);
  assert.equal(a.getState().confirm, false);
});
