import { test } from "node:test";
import assert from "node:assert/strict";
import { createEventEditSheetStore } from "./event-edit-sheet-store.ts";

test("two edit sheets keep separate drafts and start from their own mount time", () => {
  const firstDate = new Date("2026-12-31T21:00:00Z");
  const secondDate = new Date("2027-01-02T20:00:00Z");
  const first = createEventEditSheetStore(firstDate);
  const second = createEventEditSheetStore(secondDate);
  first.getState().setTitle("New Year");
  first.getState().setShowDatePicker(true);
  first.getState().setEventImages(["a.jpg"]);
  const s = second.getState();
  assert.deepEqual([s.title, s.showDatePicker, s.eventImages, s.eventDate], ["", false, [], secondDate]);
  assert.equal(first.getState().eventDate, firstDate);
});

test("picked images are appended up to the cap and removed by index", () => {
  const store = createEventEditSheetStore(new Date(0));
  store.getState().setEventImages(["a", "b", "c", "d"]);
  store.getState().appendEventImages(["e", "f"], 5);
  assert.deepEqual(store.getState().eventImages, ["a", "b", "c", "d", "e"]);
  store.getState().removeEventImage(1);
  assert.deepEqual(store.getState().eventImages, ["a", "c", "d", "e"]);
});
