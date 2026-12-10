import { test } from "node:test";
import assert from "node:assert/strict";

import { SPINNER_FOLLOWS_PARENT, spinnerSizeFor } from "./spinner-size.ts";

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
