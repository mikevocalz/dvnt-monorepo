import assert from "node:assert/strict";
import test from "node:test";
import type { ReservedRegion } from "@nyc-tron/core/folds";

import { resolveAdaptiveNavigationPlacement, tronDeviceFamily } from "./adaptive-navigation.ts";
import { deviceFamily } from "./device-family.ts";
import { navigationFolds } from "./fold-regions.ts";
import { windowSizeClassForWidth } from "../theme/layout.ts";

const margins = { top: 0, left: 0, bottom: 0, right: 0 };

/** What androidx.window reports for a book-style foldable's hinge. */
const hinge: ReservedRegion = {
  kind: "division", x: 180, y: 0, width: 0, height: 800, margins, active: true,
  orientation: "vertical", state: "flat", occlusionType: "none", separating: false,
};
const camera: ReservedRegion = { kind: "occlusion", x: 150, y: 0, width: 60, height: 30, margins, active: true };

/** A 360dp-wide Android screen that has never been seen wide: a phone, by every other signal. */
const cover = { platform: "android", isPad: false, screenWidth: 360, screenHeight: 800, wasOnceWide: false, hasHardwareEdge: false } as const;

function placement(regions: readonly ReservedRegion[], moduleLinked: boolean) {
  return resolveAdaptiveNavigationPlacement({
    platform: "android",
    sizeClass: windowSizeClassForWidth(360),
    heightDp: 800,
    folds: navigationFolds(regions, moduleLinked),
    isRTL: false,
    ...deviceFamily(cover),
  });
}

test("without the native module there are never folds, whatever is passed", () => {
  assert.deepEqual(navigationFolds([hinge], false), []);
  assert.deepEqual(navigationFolds([], false), []);
  assert.equal(navigationFolds([hinge], false), navigationFolds([], true), "the same empty list every time");
});

test("a binary without the module resolves the 360-wide screen exactly as before: bottom tabs", () => {
  const withoutModule = placement([hinge], false);
  assert.equal(withoutModule.position, "bottom");
  assert.equal(withoutModule.kind, "bottom-compact");
  assert.equal(withoutModule.rail, false);
  assert.deepEqual(withoutModule, placement([], false));
});

test("a non-empty region set resolves the rail on a 360-wide cover screen", () => {
  const withFold = placement([hinge], true);
  assert.equal(withFold.position, "right");
  assert.equal(withFold.rail, true);
  assert.equal(withFold.kind, "rail-collapsed");
  assert.equal(withFold.menuInRail, true);
});

test("the module with nothing to report changes nothing", () => {
  assert.deepEqual(placement([], true), placement([], false));
});

test("a camera occlusion is not a fold", () => {
  assert.deepEqual(navigationFolds([camera], true), []);
  assert.equal(placement([camera], true).position, "bottom");
});

test("a division region becomes one fold with the geometry the policy reads", () => {
  const [fold, ...rest] = navigationFolds([camera, hinge], true);
  assert.equal(rest.length, 0);
  assert.equal(fold.orientation, "vertical");
  assert.equal(fold.x, 180);
  assert.equal(fold.height, 800);
});

test("a fold makes the family foldable for Tron's shell resolver", () => {
  const folds = navigationFolds([hinge], true);
  assert.equal(tronDeviceFamily({ folds, isTablet: false }), "foldable");
  assert.equal(tronDeviceFamily({ folds: [], isTablet: false }), "phone");
  assert.equal(tronDeviceFamily({ folds: [], isTablet: true }), "tablet");
  assert.equal(tronDeviceFamily({ folds: [] }), "unknown");
});
