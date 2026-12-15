/**
 * node --test packages/app/components/instance-stores.test.ts
 *
 * These components mount many times at once: a translate button and seek bar
 * per post, a location or mention field per form input, a lightbox provider
 * and carousel per feed post, a masonry feed per tab. Each creates its store
 * on mount; these tests hold that instances never share state and that the
 * updater actions read the latest value.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { createTranslateButtonStore } from "./ui/translate-button-store.ts";
import { createLocationFieldStore } from "./ui/location-autocomplete-store.ts";
import { createMentionFieldStore } from "./ui/user-mention-autocomplete-store.ts";
import { createVideoSeekBarStore } from "./video-seek-bar-store.ts";
import { createMediaLightboxStore } from "./media/media-lightbox-store.ts";
import { createPostMediaCarouselStore } from "./media/post-media-carousel-store.ts";
import { createMasonryFeedStore } from "./feed/masonry-feed-store.ts";

test("a failed translation on one post leaves the next post's button alone", () => {
  const a = createTranslateButtonStore();
  const b = createTranslateButtonStore();
  a.getState().setIsLoading(true);
  a.getState().setHasError(true);
  assert.deepEqual([b.getState().isLoading, b.getState().hasError], [false, false]);
});

test("two location fields on one form search independently", () => {
  const venue = createLocationFieldStore<{ id: string }, { at: number }, { name: string }>("Brooklyn", true);
  const second = createLocationFieldStore<{ id: string }>("");
  venue.getState().setPredictions([{ id: "p1" }]);
  venue.getState().setIsLoading(true);
  venue.getState().setLocationBlocked({ canOpenSettings: true });
  assert.equal(venue.getState().query, "Brooklyn");
  assert.equal(venue.getState().googleApiUnavailable, true);
  assert.deepEqual(second.getState().predictions, []);
  assert.equal(second.getState().isLoading, false);
  assert.equal(second.getState().locationBlocked, null);
  assert.equal(second.getState().googleApiUnavailable, false);
});

test("mention suggestions and caret are per field", () => {
  const caption = createMentionFieldStore();
  const comment = createMentionFieldStore();
  caption.getState().setCursorPosition(12);
  caption.getState().setShowSuggestions(true);
  assert.deepEqual([comment.getState().cursorPosition, comment.getState().showSuggestions], [0, false]);
});

test("dragging one seek bar does not move another", () => {
  const a = createVideoSeekBarStore();
  const b = createVideoSeekBarStore();
  a.getState().setIsDragging(true);
  a.getState().setLocalProgress(0.4);
  assert.deepEqual([b.getState().isDragging, b.getState().localProgress], [false, 0]);
});

test("lightbox opens at the tapped page and closes without losing the page", () => {
  const post1 = createMediaLightboxStore();
  const post2 = createMediaLightboxStore();
  post1.getState().openAt(2);
  assert.deepEqual(
    [post1.getState().isOpen, post1.getState().openIndex, post1.getState().initialIndex],
    [true, 2, 2],
  );
  post1.getState().setOpenIndex(3);
  assert.equal(post1.getState().initialIndex, 2, "scrolling does not move the opening offset");
  post1.getState().setClosed();
  assert.equal(post1.getState().isOpen, false);
  assert.equal(post2.getState().isOpen, false);
  assert.equal(post2.getState().openIndex, 0);
});

test("every carousel starts at its first slide", () => {
  const a = createPostMediaCarouselStore();
  a.getState().setCurrentSlide(3);
  a.getState().setLightboxOpen(true);
  const b = createPostMediaCarouselStore();
  assert.deepEqual([b.getState().currentSlide, b.getState().lightboxOpen], [0, false]);
});

test("masonry feed keeps its width and counts viewport revisions", () => {
  const feed = createMasonryFeedStore();
  assert.equal(feed.getState().containerWidth, null);
  feed.getState().setContainerWidth(820);
  const before = feed.getState();
  feed.getState().setContainerWidth(820);
  assert.equal(feed.getState(), before, "an unchanged width does not notify subscribers");
  feed.getState().bumpViewportRevision();
  feed.getState().bumpViewportRevision();
  assert.equal(feed.getState().viewportRevision, 2);
  assert.equal(createMasonryFeedStore().getState().viewportRevision, 0);
});
