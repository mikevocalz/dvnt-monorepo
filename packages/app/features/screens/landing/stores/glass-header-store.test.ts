import { test } from "node:test";
import assert from "node:assert/strict";
import { createGlassHeaderStore } from "./glass-header-store.ts";

test("each GlassHeader instance keeps its own glass, nav metrics and menu state", () => {
  const a = createGlassHeaderStore(false);
  const b = createGlassHeaderStore(true);
  assert.equal(a.getState().glassOn, false);
  assert.equal(b.getState().glassOn, true);

  a.getState().setGlassOn((prev) => !prev);
  assert.equal(a.getState().glassOn, true);
  assert.equal(b.getState().glassOn, true);
  b.getState().setGlassOn(false);
  assert.equal(a.getState().glassOn, true);

  a.getState().setNavMetrics((prev) => {
    const next = [...prev];
    next[2] = { x: 40, width: 60 };
    return next;
  });
  assert.deepEqual(a.getState().navMetrics[2], { x: 40, width: 60 });
  assert.equal(a.getState().navMetrics.length, 3);
  assert.deepEqual(b.getState().navMetrics, []);

  a.getState().setMenuOpen(true);
  assert.equal(a.getState().menuOpen, true);
  assert.equal(b.getState().menuOpen, false);
});
