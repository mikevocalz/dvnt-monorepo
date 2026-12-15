import assert from "node:assert/strict";
import test from "node:test";

import { inputFrameClassName, inputShape, secureToggleLabel } from "./input-model.ts";

test("a labelled plain field is a Tron TextField", () => {
  assert.equal(inputShape({ label: "Promo code", hasRightIcon: false }), "text-field");
  assert.equal(inputShape({ label: "Email", secureTextEntry: false, hasRightIcon: false }), "text-field");
});

test("no label, a password toggle or a right icon needs the bare input", () => {
  assert.equal(inputShape({ hasRightIcon: false }), "bare");
  assert.equal(inputShape({ label: "", hasRightIcon: false }), "bare");
  assert.equal(inputShape({ label: "Password", secureTextEntry: true, hasRightIcon: false }), "bare");
  assert.equal(inputShape({ label: "Search", hasRightIcon: true }), "bare");
});

test("the toggle is named for what pressing it does", () => {
  assert.equal(secureToggleLabel(true), "Show password");
  assert.equal(secureToggleLabel(false), "Hide password");
});

test("the frame has one border colour: strong normally, danger on error", () => {
  const colours = (classes: string) => classes.split(" ").filter((c) => /^border-[a-z]/.test(c));
  assert.deepEqual(colours(inputFrameClassName(false)), ["border-border-strong"]);
  assert.deepEqual(colours(inputFrameClassName(true)), ["border-danger"]);
  assert.ok(inputFrameClassName(false).split(" ").includes("min-h-[48px]"));
});
