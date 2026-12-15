import { test } from "node:test";
import assert from "node:assert/strict";
import { createTextPostSurfaceStore } from "./text-post-surface-store.ts";

test("each text post surface measures its own width", () => {
  const feedRow = createTextPostSurfaceStore();
  const gridTile = createTextPostSurfaceStore();
  assert.equal(feedRow.getState().width, 0);
  feedRow.getState().setWidth(390);
  assert.equal(feedRow.getState().width, 390);
  assert.equal(gridTile.getState().width, 0);
  gridTile.getState().setWidth(128);
  assert.equal(feedRow.getState().width, 390);
  assert.equal(gridTile.getState().width, 128);
});
