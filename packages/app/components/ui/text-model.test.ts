import assert from "node:assert/strict";
import test from "node:test";

import { headingLevel, needsNativeText } from "./text-model.ts";

test("h1 to h4 are headings at their level; everything else is plain text", () => {
  assert.equal(headingLevel("h1"), 1);
  assert.equal(headingLevel("h2"), 2);
  assert.equal(headingLevel("h3"), 3);
  assert.equal(headingLevel("h4"), 4);
  for (const variant of ["default", "p", "blockquote", "code", "lead", "large", "small", "muted"] as const) {
    assert.equal(headingLevel(variant), null, variant);
  }
});

test("native always uses Tron's Text: it forwards every prop there", () => {
  for (const platform of ["ios", "android"]) {
    assert.equal(needsNativeText({ onPress: () => {}, ellipsizeMode: "tail" }, platform), false);
    assert.equal(needsNativeText({ children: "x" }, platform), false);
  }
});

test("web keeps React Native's Text only for props a <span> cannot carry", () => {
  assert.equal(needsNativeText({ children: "Tag", className: "text-sm" }, "web"), false);
  assert.equal(needsNativeText({ numberOfLines: 1, style: {}, "aria-label": "x", "data-x": 1 }, "web"), false);
  assert.equal(needsNativeText({ onPress: () => {} }, "web"), true);
  assert.equal(needsNativeText({ onLayout: () => {} }, "web"), true);
  assert.equal(needsNativeText({ ellipsizeMode: "tail" }, "web"), true);
});

test("a prop passed as undefined does not force the fallback", () => {
  assert.equal(needsNativeText({ onPress: undefined, children: "x" }, "web"), false);
});
