import assert from "node:assert/strict";
import test from "node:test";

import { SHEET_HEADER_LABELS, sheetHeaderToolbar } from "./sheet-header-model.ts";

test("the toolbar keeps the divider and drops Tron's surface", () => {
  const toolbar = sheetHeaderToolbar("Comments", false);
  assert.equal(toolbar.unstyled, true);
  assert.match(toolbar.className, /\bborder-b\b/);
  assert.doesNotMatch(toolbar.className, /\bbg-/);
  assert.match(toolbar.titleClassName, /\btext-primary\b/);
});

test("the action group is named after the sheet", () => {
  assert.equal(sheetHeaderToolbar("Replies", true).actionsLabel, "Replies actions");
});

test("Back shows only when the caller can go back", () => {
  assert.equal(sheetHeaderToolbar("Chat", false).showBack, false);
  assert.equal(sheetHeaderToolbar("Chat", true).showBack, true);
});

test("the icon-only controls have names", () => {
  assert.deepEqual(SHEET_HEADER_LABELS, { back: "Back", close: "Close" });
});
