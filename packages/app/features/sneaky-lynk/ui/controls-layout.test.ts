import test from "node:test";
import assert from "node:assert/strict";
import { controlButtonSize, controlsLayout, MIN_TOUCH_TARGET } from "./controls-layout.ts";

test("native dock fits narrow phones and landscape safe areas with usable targets", () => {
  for (const [width, left, right] of [[320, 0, 0], [360, 0, 0], [375, 0, 0], [390, 0, 0], [667, 44, 44], [844, 59, 59], [768, 0, 0], [1024, 0, 0]]) {
    for (const count of [4, 5]) {
      const dock = controlsLayout(width, left, right, count);
      assert.ok(dock.size >= 44);
      const occupied = left + right + dock.sidePadding * 2 + dock.glassPadding * 2 + 2 + dock.size * count + dock.gap * (count - 1);
      assert.ok(occupied <= width, `${count} controls overflow ${width}pt: ${occupied}`);
    }
  }
});

test("every dock and quick-action button is at least 44pt square", () => {
  assert.equal(MIN_TOUCH_TARGET, 44);
  assert.equal(controlButtonSize(undefined, true), 44);
  assert.equal(controlButtonSize(undefined, false), 52);
  // A dock squeezed by a narrow screen passes its computed diameter; a value
  // under 44 must still come back as 44.
  for (const diameter of [0, 20, 36, 43, 44, 48, 52, 60]) {
    for (const compact of [true, false]) {
      const size = controlButtonSize(diameter, compact);
      assert.ok(size >= MIN_TOUCH_TARGET, `${diameter}pt ${compact ? "compact" : "dock"} button is ${size}pt`);
      assert.equal(size, Math.max(44, diameter));
    }
  }
  for (const width of [240, 280, 320, 375, 1024]) {
    for (const count of [4, 5]) {
      const dock = controlsLayout(width, 0, 0, count);
      assert.ok(controlButtonSize(dock.size, false) >= MIN_TOUCH_TARGET, `${width}pt dock with ${count} controls`);
    }
  }
});
