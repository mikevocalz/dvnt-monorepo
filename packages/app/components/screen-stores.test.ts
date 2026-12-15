/**
 * node --test packages/app/components/screen-stores.test.ts
 *
 * App-shell components (story overlay, rating sheet, biometric lock, splash)
 * create their store on mount, so each mount starts from the same state the
 * component state it replaces did, and a reset clears what it should.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createStoryViewerOverlayStore } from "./story-viewer-overlay-store.ts";
import { createEventRatingDraftStore } from "./event-rating-modal-store.ts";
import { createBiometricLockStore } from "./biometric-lock-store.ts";
import { createSplashScreenStore } from "./animated-splash-screen-store.ts";

test("story overlay clears its composer when the segment changes", () => {
  const overlay = createStoryViewerOverlayStore({ viewSession: 1, groupIndex: 0, index: 0 });
  const s = overlay.getState();
  s.setReplyText("nice");
  s.setSendingReply(true);
  s.setComposerFocused(true);
  s.setShowViewers(true);
  s.toggleShowTags();
  s.addFloatingEmoji({ id: 1, emoji: "🔥" });
  s.addFloatingEmoji({ id: 2, emoji: "😍" });
  s.removeFloatingEmoji(1);
  assert.deepEqual(overlay.getState().floatingEmojis, [{ id: 2, emoji: "😍" }]);
  overlay.getState().resetSegmentUi();
  const after = overlay.getState();
  assert.deepEqual(
    [after.replyText, after.sendingReply, after.composerFocused, after.showViewers, after.showTags, after.floatingEmojis],
    ["", false, false, false, false, []],
  );
  assert.equal(after.muted, true, "mute survives a segment change");
});

test("modal, lock and splash state start fresh on every mount", () => {
  const rating = createEventRatingDraftStore();
  rating.getState().setRating(4);
  rating.getState().setComment("great");
  assert.deepEqual([createEventRatingDraftStore().getState().rating, createEventRatingDraftStore().getState().comment], [0, ""]);

  const lock = createBiometricLockStore();
  lock.getState().setIsLocked(true);
  lock.getState().setBiometricName("Touch ID");
  const fresh = createBiometricLockStore().getState();
  assert.deepEqual([fresh.isLocked, fresh.biometricName], [false, "Face ID"]);

  const splash = createSplashScreenStore();
  splash.getState().setBootTimedOut(true);
  assert.equal(createSplashScreenStore().getState().bootTimedOut, false);
  assert.equal(createSplashScreenStore().getState().apiStatus, "checking...");
});
