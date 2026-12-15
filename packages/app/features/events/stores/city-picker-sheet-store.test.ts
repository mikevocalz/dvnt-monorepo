import { test } from "node:test";
import assert from "node:assert/strict";
import { createCityPickerSheetStore } from "./city-picker-sheet-store.ts";

test("two city pickers keep separate search text and location requests", () => {
  const first = createCityPickerSheetStore();
  const second = createCityPickerSheetStore();
  first.getState().setSearchQuery("Brook");
  first.getState().setRequestingLocation(true);
  assert.deepEqual([second.getState().searchQuery, second.getState().requestingLocation], ["", false]);
});
