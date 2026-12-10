import assert from "node:assert/strict";
import { test } from "node:test";

import { smallSpinnerSize } from "./spinner-size.ts";

test("Android takes Tron's 20dp size, not the 32dp default", () => {
  assert.equal(smallSpinnerSize("android"), "sm");
});

test("iOS and web keep the system's regular 20pt indicator", () => {
  assert.equal(smallSpinnerSize("ios"), "md");
  assert.equal(smallSpinnerSize("web"), "md");
});
