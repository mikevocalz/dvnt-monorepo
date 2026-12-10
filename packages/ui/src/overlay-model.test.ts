import assert from "node:assert/strict";
import test from "node:test";

import { cardSurface, drawerPresentation, formFieldShape } from "./overlay-model.ts";

test("card variants map to Tron surfaces", () => {
  assert.equal(cardSurface("default"), "sunken");
  assert.equal(cardSurface("elevated"), "raised");
});

test("only a titled bottom drawer is a Tron Sheet", () => {
  assert.equal(drawerPresentation("bottom", "Post options"), "tron-sheet");
  assert.equal(drawerPresentation("bottom", undefined), "modal");
  assert.equal(drawerPresentation("bottom", "  "), "modal");
  assert.equal(drawerPresentation("right", "Filters"), "modal");
  assert.equal(drawerPresentation("left", "Filters"), "modal");
});

test("a field needs a label to be a Tron Field", () => {
  assert.equal(formFieldShape("Bio"), "tron-field");
  assert.equal(formFieldShape(undefined), "plain");
  assert.equal(formFieldShape(""), "plain");
});
