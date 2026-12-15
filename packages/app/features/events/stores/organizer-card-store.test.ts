import { test } from "node:test";
import assert from "node:assert/strict";
import { createOrganizerCardStore } from "./organizer-card-store.ts";

test("two organizer cards keep separate follow and picker state", () => {
  const first = createOrganizerCardStore();
  const second = createOrganizerCardStore();
  first.getState().setFollowing(true);
  first.getState().togglePickerOpen();
  assert.deepEqual([first.getState().following, first.getState().pickerOpen], [true, true]);
  assert.deepEqual([second.getState().following, second.getState().pickerOpen], [false, false]);
  first.getState().togglePickerOpen();
  assert.equal(first.getState().pickerOpen, false);
  second.getState().setPickerOpen(true);
  assert.equal(first.getState().pickerOpen, false);
});
