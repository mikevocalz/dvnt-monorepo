import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicationFieldStore } from "./publication-field-store.ts";

test("each publication field opens its own publish-time picker", () => {
  const create = createPublicationFieldStore();
  const edit = createPublicationFieldStore();
  create.getState().setPickerOpen(true);
  assert.equal(create.getState().pickerOpen, true);
  assert.equal(edit.getState().pickerOpen, false);
  create.getState().togglePickerOpen();
  edit.getState().togglePickerOpen();
  assert.equal(create.getState().pickerOpen, false);
  assert.equal(edit.getState().pickerOpen, true);
});
