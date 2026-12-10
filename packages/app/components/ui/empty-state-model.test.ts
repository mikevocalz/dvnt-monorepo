import assert from "node:assert/strict";
import test from "node:test";

import { EMPTY_STATE_CLASSES, emptyStatePadding, glowColor } from "./empty-state-model.ts";

test("a six-digit hex accent takes the glow alpha", () => {
  assert.equal(glowColor("#379ED8", "08"), "#379ED808");
  assert.equal(glowColor("#ff5bfc", "12"), "#ff5bfc12");
});

test("an accent that cannot take an alpha byte gets no glow, not a broken colour", () => {
  assert.equal(glowColor("#fff", "08"), "transparent");
  assert.equal(glowColor("red", "12"), "transparent");
  assert.equal(glowColor("rgb(1,2,3)", "08"), "transparent");
  assert.equal(glowColor("#379ED8FF", "08"), "transparent");
});

test("compact halves the vertical padding", () => {
  assert.equal(emptyStatePadding(false), 64);
  assert.equal(emptyStatePadding(true), 32);
});

test("title and description each carry exactly one font size and one colour token", () => {
  const sizes = (c: string) => c.split(" ").filter((x) => /^text-(xs|sm|base|lg|xl|\dxl)$/.test(x));
  assert.deepEqual(sizes(EMPTY_STATE_CLASSES.title), ["text-xl"]);
  assert.deepEqual(sizes(EMPTY_STATE_CLASSES.description), ["text-base"]);
  assert.match(EMPTY_STATE_CLASSES.title, /\btext-text\b/);
  assert.match(EMPTY_STATE_CLASSES.description, /\btext-text-muted\b/);
});
