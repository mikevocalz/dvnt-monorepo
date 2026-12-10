import assert from "node:assert/strict";
import test from "node:test";
import { TAB_BAR_CLEARANCE, TAB_BAR_TOP_CLEARANCE, tabBarInsets } from "./tab-bar-insets.ts";

test("a phone clears the floating tab pill and nothing else", () => {
  assert.deepEqual(
    tabBarInsets({ railShown: false, railWidth: 0, isPad: false, safeAreaBottom: 34 }),
    { bottom: 34 + TAB_BAR_CLEARANCE, top: 0, right: 0 },
  );
});

test("with a rail there is no tab bar to clear, top or bottom", () => {
  for (const isPad of [false, true]) {
    assert.deepEqual(
      tabBarInsets({ railShown: true, railWidth: 78, isPad, safeAreaBottom: 20 }),
      { bottom: 20, top: 0, right: 78 },
    );
  }
});

test("an iPad still showing its top tab bar keeps the top clearance", () => {
  assert.equal(
    tabBarInsets({ railShown: false, railWidth: 0, isPad: true, safeAreaBottom: 20 }).top,
    TAB_BAR_TOP_CLEARANCE,
  );
});
