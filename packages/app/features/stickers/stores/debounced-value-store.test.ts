import { test } from "node:test";
import assert from "node:assert/strict";
import { createDebouncedValueStore } from "./debounced-value-store.ts";

test("each useDebouncedValue instance keeps its own debounced value", () => {
  const search = createDebouncedValueStore("");
  const autocomplete = createDebouncedValueStore("ca");
  search.getState().setDebounced("cats");
  assert.equal(search.getState().debounced, "cats");
  assert.equal(autocomplete.getState().debounced, "ca");
  autocomplete.getState().setDebounced("cat");
  assert.equal(search.getState().debounced, "cats");
  search.getState().reset();
  assert.equal(search.getState().debounced, "");
  assert.equal(autocomplete.getState().debounced, "cat");
});
