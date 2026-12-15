import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clampForStageWidth,
  clampSize,
  COMPACT_CLAMP,
  EMPTY_WHOLE_PICTURE,
  holdsClamp,
  REGULAR_CLAMP,
  showsWholePicture,
  toggleWholePicture,
  videoObjectFit,
} from "./tile-aspect.ts";
import { TABLET_MIN_WIDTH } from "./stage-layout.ts";

test("a stage under 700 wide is a phone stage (3:4 to 1:1); 700 and up is landscape (4:3 to 16:9)", () => {
  assert.equal(clampForStageWidth(390), COMPACT_CLAMP);
  assert.equal(clampForStageWidth(TABLET_MIN_WIDTH - 1), COMPACT_CLAMP);
  assert.equal(clampForStageWidth(TABLET_MIN_WIDTH), REGULAR_CLAMP);
  assert.equal(clampForStageWidth(1440), REGULAR_CLAMP);
  assert.equal(clampForStageWidth(Number.NaN), COMPACT_CLAMP);
});

test("clampSize returns the largest box inside the space that holds the clamp, in both directions", () => {
  // Too wide for a phone: width comes down to square.
  assert.deepEqual(clampSize(366, 206, COMPACT_CLAMP), { width: 206, height: 206 });
  // Too tall for a phone: height comes down to 3:4.
  assert.deepEqual(clampSize(179, 400, COMPACT_CLAMP), { width: 179, height: 238 });
  // Already inside: unchanged.
  assert.deepEqual(clampSize(180, 200, COMPACT_CLAMP), { width: 180, height: 200 });
  // Too wide for a desktop: width comes down to 16:9.
  assert.deepEqual(clampSize(1000, 300, REGULAR_CLAMP), { width: 533, height: 300 });
  // Too tall for a desktop: height comes down to 4:3.
  assert.deepEqual(clampSize(380, 432, REGULAR_CLAMP), { width: 380, height: 285 });
});

test("rounding never pushes a clamped box outside its clamp", () => {
  for (const clamp of [COMPACT_CLAMP, REGULAR_CLAMP]) {
    for (let width = 1; width <= 1500; width += 7) {
      for (let height = 1; height <= 1000; height += 11) {
        const box = clampSize(width + 0.6, height + 0.4, clamp);
        assert.ok(box.width <= width && box.height <= height, `${width}x${height} -> ${box.width}x${box.height} grew`);
        assert.ok(holdsClamp(box, clamp), `${width}x${height} -> ${box.width}x${box.height}`);
      }
    }
  }
});

test("bad input gives an empty box, never NaN or a negative size", () => {
  for (const [w, h] of [[Number.NaN, 100], [100, Number.POSITIVE_INFINITY], [-5, -5], [0, 0]]) {
    const box = clampSize(w, h, COMPACT_CLAMP);
    assert.ok(Number.isFinite(box.width) && box.width >= 0);
    assert.ok(Number.isFinite(box.height) && box.height >= 0);
  }
});

test("video covers its tile unless the viewer asked for the whole picture", () => {
  assert.equal(videoObjectFit(false), "cover");
  assert.equal(videoObjectFit(true), "contain");
});

test("Show whole picture is per person and lasts for the rest of the Lynk", () => {
  let state = EMPTY_WHOLE_PICTURE;
  assert.equal(showsWholePicture(state, "room-1", "ana"), false);
  state = toggleWholePicture(state, "room-1", "ana");
  assert.equal(showsWholePicture(state, "room-1", "ana"), true);
  assert.equal(showsWholePicture(state, "room-1", "mo"), false, "one person's choice leaves others on cover");
  state = toggleWholePicture(state, "room-1", "mo");
  assert.equal(showsWholePicture(state, "room-1", "ana"), true);
  assert.equal(showsWholePicture(state, "room-1", "mo"), true);
  state = toggleWholePicture(state, "room-1", "ana");
  assert.equal(showsWholePicture(state, "room-1", "ana"), false, "turning it off goes back to cover");
  assert.equal(showsWholePicture(state, "room-1", "mo"), true);
});

test("another Lynk starts from cover for everyone", () => {
  let state = toggleWholePicture(EMPTY_WHOLE_PICTURE, "room-1", "ana");
  assert.equal(showsWholePicture(state, "room-2", "ana"), false);
  state = toggleWholePicture(state, "room-2", "mo");
  assert.deepEqual(state, { roomId: "room-2", personIds: ["mo"] });
  assert.equal(showsWholePicture(state, "room-1", "ana"), false);
});
