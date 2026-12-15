import assert from "node:assert/strict";
import test from "node:test";

import { resolveTabValue, tabBarTabs, triggerLabel } from "./tabs-model.ts";

test("a controlled value wins, including the empty string", () => {
  assert.equal(resolveTabValue("selfie", "id"), "selfie");
  assert.equal(resolveTabValue("", "id"), "");
  assert.equal(resolveTabValue(undefined, "id"), "id");
});

test("text triggers become Tron tabs with exactly the selected one active", () => {
  const tabs = tabBarTabs(
    [
      { value: "id", label: "ID Document", disabled: false },
      { value: "selfie", label: "Face Scan", disabled: true },
    ],
    "selfie",
  );
  assert.deepEqual(tabs, [
    { key: "id", label: "ID Document", active: false, disabled: false },
    { key: "selfie", label: "Face Scan", active: true, disabled: true },
  ]);
});

test("one trigger without a text label keeps the whole list off Tron's TabBar", () => {
  assert.equal(
    tabBarTabs(
      [
        { value: "id", label: "ID Document", disabled: false },
        { value: "selfie", label: null, disabled: false },
      ],
      "id",
    ),
    null,
  );
  assert.equal(tabBarTabs([{ value: "a", label: "  ", disabled: false }], "a"), null);
  assert.equal(tabBarTabs([], "a"), null);
});

test("no value selected leaves every tab inactive", () => {
  const tabs = tabBarTabs([{ value: "a", label: "A", disabled: false }], "");
  assert.equal(tabs?.[0].active, false);
});

test("the label prop wins over children; element children have no label", () => {
  assert.equal(triggerLabel("ID Document", { type: "Icon" }), "ID Document");
  assert.equal(triggerLabel(undefined, "Face Scan"), "Face Scan");
  assert.equal(triggerLabel(undefined, 2), "2");
  assert.equal(triggerLabel(undefined, [{ type: "Icon" }, { type: "Text" }]), null);
});
