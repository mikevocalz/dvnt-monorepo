import { test } from "node:test";
import assert from "node:assert/strict";
import { createImageTaggerStore, type TaggedUser } from "./image-tagger-store.ts";

const alice: TaggedUser = { id: 1, username: "alice", avatar: "", x: 0.2, y: 0.3 };
const bob: TaggedUser = { id: 2, username: "bob", avatar: "", x: 0.5, y: 0.5 };

test("carousel slides keep separate tagger state", () => {
  const first = createImageTaggerStore([alice]);
  const second = createImageTaggerStore([]);

  first.getState().setTags((prev) => [...prev, bob]);
  first.getState().toggleShowTags();
  first.getState().setPendingPosition({ x: 0.4, y: 0.6 });
  first.getState().setSearchQuery("bo");
  first.getState().setSearchResults([{ id: 2, username: "bob", avatar: "" }]);
  first.getState().setIsSearching(true);
  first.getState().setIsSaving(true);

  assert.deepEqual(first.getState().tags, [alice, bob]);
  assert.equal(first.getState().showTags, false);
  assert.deepEqual(first.getState().pendingPosition, { x: 0.4, y: 0.6 });

  const untouched = second.getState();
  assert.deepEqual(untouched.tags, []);
  assert.equal(untouched.showTags, true);
  assert.equal(untouched.pendingPosition, null);
  assert.equal(untouched.searchQuery, "");
  assert.deepEqual(untouched.searchResults, []);
  assert.equal(untouched.isSearching, false);
  assert.equal(untouched.isSaving, false);
});

test("functional and plain tag updates apply against the current tags", () => {
  const store = createImageTaggerStore([alice, bob]);
  store.getState().setTags((prev) =>
    prev.map((t) => (t.id === 2 ? { ...t, x: 0.9, y: 0.1 } : t)),
  );
  assert.deepEqual(store.getState().tags[1], { ...bob, x: 0.9, y: 0.1 });
  store.getState().setTags([alice]);
  assert.deepEqual(store.getState().tags, [alice]);
  store.getState().toggleShowTags();
  store.getState().toggleShowTags();
  assert.equal(store.getState().showTags, true);
});
