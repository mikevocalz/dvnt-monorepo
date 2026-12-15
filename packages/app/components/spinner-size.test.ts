import assert from "node:assert/strict";
import { test } from "node:test";

import { SPINNER_FOLLOWS_PARENT, smallSpinnerSize, spinnerSizeFor } from "./spinner-size.ts";

test("Android takes Tron's 20dp size, not the 32dp default", () => {
  assert.equal(smallSpinnerSize("android"), "sm");
});

test("iOS and web keep the system's regular 20pt indicator", () => {
  assert.equal(smallSpinnerSize("ios"), "md");
  assert.equal(smallSpinnerSize("web"), "md");
});

test("a small indicator stays the 20-unit one on every platform", () => {
  assert.equal(spinnerSizeFor("small", "ios"), "md");
  assert.equal(spinnerSizeFor("small", "web"), "md");
  assert.equal(spinnerSizeFor("small", "android"), "sm");
});

test("a large indicator is Tron's largest everywhere", () => {
  for (const os of ["ios", "android", "web"]) assert.equal(spinnerSizeFor("large", os), "lg");
});

test("the spinner takes its cross-axis position from the parent", () => {
  assert.deepEqual(SPINNER_FOLLOWS_PARENT, { alignSelf: "auto" });
});
