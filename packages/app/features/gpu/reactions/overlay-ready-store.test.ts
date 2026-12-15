/**
 * node --test packages/app/features/gpu/reactions/overlay-ready-store.test.ts
 *
 * Each GpuReactionOverlay builds its own engine; one overlay going ready (or
 * tearing down) must not start or stop another's render loop.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOverlayReadyStore } from "./overlay-ready-store.ts";

test("overlay ready flags are per overlay", () => {
  const a = createOverlayReadyStore();
  const b = createOverlayReadyStore();
  a.getState().setReady(true);
  assert.equal(a.getState().ready, true);
  assert.equal(b.getState().ready, false);
  a.getState().setReady(false);
  assert.equal(a.getState().ready, false);
});
