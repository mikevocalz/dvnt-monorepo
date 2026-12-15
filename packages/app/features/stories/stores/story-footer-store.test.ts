import { test } from "node:test";
import assert from "node:assert/strict";
import { createStoryFooterStore } from "./story-footer-store.ts";

test("each StoryFooter instance keeps its own reply and reaction state", () => {
  const a = createStoryFooterStore();
  const b = createStoryFooterStore();

  a.getState().setReplyText("hey");
  a.getState().setIsInputFocused(true);
  a.getState().setIsSending(true);
  a.getState().setShowTally(true);
  assert.equal(b.getState().replyText, "");
  assert.equal(b.getState().isInputFocused, false);
  assert.equal(b.getState().isSending, false);
  assert.equal(b.getState().showTally, false);

  const bump = (emoji: string) =>
    a.getState().setReactionCounts((prev) => ({
      ...prev,
      [emoji]: (prev[emoji] || 0) + 1,
    }));
  bump("🔥");
  bump("🔥");
  bump("❤️");
  assert.deepEqual(a.getState().reactionCounts, { "🔥": 2, "❤️": 1 });
  assert.deepEqual(b.getState().reactionCounts, {});

  b.getState().setReactionCounts({ "😂": 1 });
  assert.deepEqual(a.getState().reactionCounts, { "🔥": 2, "❤️": 1 });

  a.getState().reset();
  assert.deepEqual(a.getState().reactionCounts, {});
  assert.equal(a.getState().replyText, "");
  assert.deepEqual(b.getState().reactionCounts, { "😂": 1 });
});

test("reset gives each StoryFooter a fresh reaction map", () => {
  const a = createStoryFooterStore();
  const before = a.getState().reactionCounts;
  a.getState().setReactionCounts((prev) => ({ ...prev, x: 1 }));
  a.getState().reset();
  assert.notEqual(a.getState().reactionCounts, before);
  assert.deepEqual(before, {});
});
