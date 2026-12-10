import assert from "node:assert/strict";
import { test } from "node:test";

import { tokenAlpha } from "./token-alpha.ts";

test("a tint keeps the token's channels and takes the given opacity", () => {
  assert.equal(tokenAlpha("#874E9F", 0.12), "rgba(135,78,159,0.12)");
  assert.equal(tokenAlpha("#3fdcff", 0.4), "rgba(63,220,255,0.4)");
});

test("opacity 0 and 1 are allowed", () => {
  assert.equal(tokenAlpha("#FFFFFF", 0), "rgba(255,255,255,0)");
  assert.equal(tokenAlpha("#06070D", 1), "rgba(6,7,13,1)");
});

test("anything but a 6-digit hex is refused", () => {
  assert.throws(() => tokenAlpha("#fff", 0.5), RangeError);
  assert.throws(() => tokenAlpha("rgba(1,2,3,0.5)", 0.5), RangeError);
  assert.throws(() => tokenAlpha("#874E9F60", 0.5), RangeError);
});

test("an opacity outside 0..1 is refused", () => {
  assert.throws(() => tokenAlpha("#874E9F", 1.2), RangeError);
  assert.throws(() => tokenAlpha("#874E9F", -0.1), RangeError);
  assert.throws(() => tokenAlpha("#874E9F", Number.NaN), RangeError);
});
