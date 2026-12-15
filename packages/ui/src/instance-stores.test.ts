/**
 * node --test packages/ui/src/instance-stores.test.ts
 *
 * Each of these components can be on screen more than once (menus, popovers,
 * stacked sheets, story viewers, room timers). Their state lives in a store
 * created per mount; these tests hold that two instances never share it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createDisclosureStore } from "./disclosure-store.ts";
import { createBottomSheetStore } from "./BottomSheet-store.ts";
import { createCameraCaptureStore } from "./media/camera-capture-store.ts";
import { createImageCropperStore } from "./media/image-cropper-store.ts";
import { createStoryViewerStore, requestedIndexFor } from "./media/story-viewer-store.ts";
import { createCountdownClock } from "./video/RoomTimer.countdown.ts";

test("two menus open and close independently", () => {
  const a = createDisclosureStore();
  const b = createDisclosureStore(true);
  a.getState().toggle();
  assert.equal(a.getState().open, true);
  assert.equal(b.getState().open, true);
  b.getState().setOpen(false);
  assert.equal(a.getState().open, true);
  assert.equal(b.getState().open, false);
  a.getState().toggle();
  a.getState().toggle();
  assert.equal(a.getState().open, true, "toggle reads the latest value, not a stale one");
});

test("stacked bottom sheets keep their own snap index and height", () => {
  const a = createBottomSheetStore(0, 800);
  const b = createBottomSheetStore(-1, 800);
  a.getState().setCurrentIndex(2);
  a.getState().setContainerHeight(600);
  assert.deepEqual([b.getState().currentIndex, b.getState().containerHeight], [-1, 800]);
  assert.deepEqual([a.getState().currentIndex, a.getState().containerHeight], [2, 600]);
});

test("camera and cropper state is per mount", () => {
  const a = createCameraCaptureStore();
  const b = createCameraCaptureStore();
  a.getState().setBusy(true);
  a.getState().setError("Couldn't take the photo. Try again.");
  assert.deepEqual([b.getState().busy, b.getState().error, b.getState().ready], [false, null, false]);

  const c = createImageCropperStore();
  const d = createImageCropperStore();
  c.getState().setCrop({ x: 4, y: -2 });
  c.getState().setZoom(2.5);
  assert.deepEqual(d.getState().crop, { x: 0, y: 0 });
  assert.equal(d.getState().zoom, 1);
});

test("story viewer seeks only when the prop differs from what is showing", () => {
  const store = createStoryViewerStore(0, false);
  // The player reports story 1; the parent echoes 1 back as currentIndex.
  store.getState().setActiveIndex(1);
  assert.equal(requestedIndexFor(store.getState(), 1), 0, "an echo is not a seek");
  store.getState().syncCurrentIndex(1);
  assert.deepEqual(
    [store.getState().previousIndex, store.getState().requestedIndex],
    [1, 0],
  );
  // The parent jumps to story 3: seek there.
  assert.equal(requestedIndexFor(store.getState(), 3), 3);
  store.getState().syncCurrentIndex(3);
  assert.deepEqual([store.getState().previousIndex, store.getState().requestedIndex], [3, 3]);
  // Same prop again: nothing changes.
  const before = store.getState();
  store.getState().syncCurrentIndex(3);
  assert.equal(store.getState(), before);

  const other = createStoryViewerStore(5, true);
  assert.deepEqual(
    [other.getState().activeIndex, other.getState().requestedIndex, other.getState().videoLoading],
    [5, 5, true],
  );
});

test("each room timer owns its clock", () => {
  const a = createCountdownClock(1_000);
  const b = createCountdownClock(1_000);
  a.getState().setNow(5_000);
  assert.equal(a.getState().now, 5_000);
  assert.equal(b.getState().now, 1_000);
});
