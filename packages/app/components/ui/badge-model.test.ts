import assert from "node:assert/strict";
import test from "node:test";

import { badgeLabel, rendersTronBadge, tronBadgeTone } from "./badge-model.ts";

test("tone map: neutral chips, a danger tone, and no Tron equivalent for the filled chip", () => {
  assert.equal(tronBadgeTone("secondary"), "neutral");
  assert.equal(tronBadgeTone("outline"), "neutral");
  assert.equal(tronBadgeTone("destructive"), "danger");
  assert.equal(tronBadgeTone("default"), null);
});

test("only plain text is a Tron label", () => {
  assert.equal(badgeLabel("Draft"), "Draft");
  assert.equal(badgeLabel(12), "12");
  assert.equal(badgeLabel("   "), null);
  assert.equal(badgeLabel({ type: "Text" }), null);
  assert.equal(badgeLabel(["#", "tag"]), null);
  assert.equal(badgeLabel(undefined), null);
});

test("Tron renders the badge only when both the variant and the children fit", () => {
  assert.equal(rendersTronBadge("secondary", "Draft"), true);
  assert.equal(rendersTronBadge("destructive", 3), true);
  assert.equal(rendersTronBadge("default", "Selected"), false);
  assert.equal(rendersTronBadge("secondary", { type: "Text" }), false);
});
