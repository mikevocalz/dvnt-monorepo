/**
 * node --test packages/app/features/profile/ui/text-cell-slide-store.test.ts
 *
 * Every text-post cell in the profile grid has its own carousel. Swiping one
 * must not move the dots on another.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTextCellSlideStore } from "./text-cell-slide-store.ts";

test("text cell slides are per cell", () => {
  const a = createTextCellSlideStore();
  const b = createTextCellSlideStore();
  a.getState().setCurrentSlide(2);
  assert.equal(a.getState().currentSlide, 2);
  assert.equal(b.getState().currentSlide, 0);
});
