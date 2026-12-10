import assert from "node:assert/strict";
import test from "node:test";

import {
  MIN_TARGET,
  buttonTitle,
  fallbackButtonClassName,
  tronButtonRecipe,
  tronTarget,
  type DvntButtonVariant,
} from "./button-model.ts";

const VARIANTS: DvntButtonVariant[] = ["default", "secondary", "outline", "link"];

/** The two checks Tron's Button makes before it renders (dist/components/Button.js). */
function tronAccepts(targetSize: number | undefined): boolean {
  return targetSize === undefined || (Number.isFinite(targetSize) && targetSize >= 44);
}

test("no DVNT height ever produces a targetSize Tron would throw on", () => {
  for (let height = -4; height <= 120; height += 0.5) {
    const target = tronTarget(height);
    assert.ok(tronAccepts(target.targetSize), `height ${height} -> targetSize ${target.targetSize}`);
  }
  for (const odd of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.ok(tronAccepts(tronTarget(odd).targetSize));
  }
});

test("a control under 44pt maps to sm with no targetSize, not to its own height", () => {
  assert.deepEqual(tronTarget(32), { size: "sm" });
  assert.deepEqual(tronTarget(36), { size: "sm" });
  assert.deepEqual(tronTarget(43.9), { size: "sm" });
  assert.equal(MIN_TARGET, 44);
});

test("44 and 48 are Tron's own sizes; other heights keep their exact target", () => {
  assert.deepEqual(tronTarget(44), { size: "md" });
  assert.deepEqual(tronTarget(48), { size: "lg" });
  assert.deepEqual(tronTarget(46), { size: "md", targetSize: 46 });
  assert.deepEqual(tronTarget(50), { size: "lg", targetSize: 50 });
  assert.deepEqual(tronTarget(56), { size: "lg", targetSize: 56 });
});

test("variant map: default is Tron primary, secondary stays secondary", () => {
  assert.equal(tronButtonRecipe("default").variant, "primary");
  assert.equal(tronButtonRecipe("default").unstyled, false);
  assert.equal(tronButtonRecipe("default").className, "");
  assert.equal(tronButtonRecipe("secondary").variant, "secondary");
  assert.equal(tronButtonRecipe("secondary").unstyled, false);
});

test("outline and link bring a whole recipe instead of fighting a Tron variant", () => {
  for (const variant of ["outline", "link"] as const) {
    const recipe = tronButtonRecipe(variant);
    assert.equal(recipe.unstyled, true, variant);
    assert.match(recipe.className, /focus-visible:ring-focus/, `${variant} keeps a focus ring`);
    assert.match(recipe.labelClassName, /font-semibold/);
  }
  assert.match(tronButtonRecipe("outline").className, /\bborder-border-strong\b/);
  assert.match(tronButtonRecipe("outline").className, /\bbg-transparent\b/);
  assert.match(tronButtonRecipe("outline").labelClassName, /\btext-text\b/);
  assert.match(tronButtonRecipe("link").labelClassName, /\btext-primary\b/);
  assert.equal(tronButtonRecipe("link").size, "sm");
});

test("no recipe puts two background or two border-colour utilities on one element", () => {
  const background = /^bg-/;
  const borderColour = /^border-(?!\d|[trblxy]$)[a-z]/;
  for (const variant of VARIANTS) {
    for (const classes of [tronButtonRecipe(variant).className, fallbackButtonClassName(variant)]) {
      const list = classes.split(/\s+/).filter(Boolean);
      assert.ok(list.filter((c) => background.test(c)).length <= 1, `${variant}: ${classes}`);
      assert.ok(list.filter((c) => borderColour.test(c)).length <= 1, `${variant}: ${classes}`);
    }
  }
});

test("no height is on the rem spacing scale, which is 14-based on native", () => {
  // min-h-11 would be 38.5pt on iOS and Android: under the 44pt target.
  for (const variant of VARIANTS) {
    for (const classes of [tronButtonRecipe(variant).className, fallbackButtonClassName(variant)]) {
      assert.doesNotMatch(classes, /(^|\s)(min-)?h-\d/, `${variant}: ${classes}`);
    }
  }
});

test("every recipe uses tokens only: no hex, rgb or palette colour", () => {
  for (const variant of VARIANTS) {
    const recipe = tronButtonRecipe(variant);
    for (const classes of [recipe.className, recipe.labelClassName, fallbackButtonClassName(variant)]) {
      assert.doesNotMatch(classes, /#|rgb|-\[#|-(gray|white|black|blue|red)\b/, `${variant}: ${classes}`);
    }
  }
});

test("the element fallback keeps a 44pt box for filled variants and never forces a row", () => {
  for (const variant of ["default", "secondary", "outline"] as const) {
    assert.ok(fallbackButtonClassName(variant).split(" ").includes("min-h-[44px]"), variant);
  }
  for (const variant of VARIANTS) {
    assert.doesNotMatch(fallbackButtonClassName(variant), /\bflex-row\b/);
  }
  assert.match(fallbackButtonClassName("default"), /\bbg-primary\b/);
  assert.match(fallbackButtonClassName("secondary"), /\bbg-surface-raised\b/);
});

test("text children become the Tron title; element children do not", () => {
  assert.equal(buttonTitle("Continue"), "Continue");
  assert.equal(buttonTitle(3), "3");
  assert.equal(buttonTitle(["Save ", 3, " changes"]), "Save 3 changes");
  assert.equal(buttonTitle(""), "");
  assert.equal(buttonTitle({ type: "Text" }), null);
  assert.equal(buttonTitle(["Save", { type: "Icon" }]), null);
  assert.equal(buttonTitle([]), null);
  assert.equal(buttonTitle(null), null);
  assert.equal(buttonTitle(undefined), null);
  assert.equal(buttonTitle(false), null);
});
