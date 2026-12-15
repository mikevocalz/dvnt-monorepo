import { test } from "node:test";
import assert from "node:assert/strict";
import { createUserPickerStore } from "./user-picker-store.ts";

test("each user picker starts from its own query and debounces independently", () => {
  const staff = createUserPickerStore("al");
  const promoter = createUserPickerStore("");
  assert.equal(staff.getState().debounced, "al");
  assert.equal(promoter.getState().debounced, "");
  promoter.getState().setDebounced("bob");
  assert.equal(promoter.getState().debounced, "bob");
  assert.equal(staff.getState().debounced, "al");
});
