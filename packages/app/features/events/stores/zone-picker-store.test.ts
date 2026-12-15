import { test } from "node:test";
import assert from "node:assert/strict";
import { createZonePickerStore } from "./zone-picker-store.ts";

test("each time-zone picker keeps its own search text", () => {
  const create = createZonePickerStore();
  const edit = createZonePickerStore();
  create.getState().setQuery("berl");
  assert.equal(create.getState().query, "berl");
  assert.equal(edit.getState().query, "");
  create.getState().setQuery("");
  assert.equal(create.getState().query, "");
});
