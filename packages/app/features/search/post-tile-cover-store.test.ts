/**
 * node --test packages/app/features/search/post-tile-cover-store.test.ts
 *
 * Search tiles each track their own cover failure; one 404 must not hide the
 * cover on any other tile.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPostTileCoverStore } from "./post-tile-cover-store.ts";

test("cover failures are per tile", () => {
  const a = createPostTileCoverStore();
  const b = createPostTileCoverStore();
  a.getState().markCoverFailed();
  assert.equal(a.getState().coverFailed, true);
  assert.equal(b.getState().coverFailed, false);
});
