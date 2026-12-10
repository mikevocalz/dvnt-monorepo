import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveAdaptiveNavigationPlacement,
  type ResolveAdaptiveNavigationPlacementInput,
} from "./adaptive-navigation.ts";
import { windowSizeClassForWidth } from "../theme/layout.ts";
import { POSTURE_FIXTURES } from "./posture-fixtures.ts";

const SIZE_CLASSES = ["compact", "medium", "expanded", "large", "extraLarge"] as const;

const base: ResolveAdaptiveNavigationPlacementInput = {
  platform: "android",
  sizeClass: "compact",
  heightDp: 800,
  folds: [],
  isRTL: false,
};
const resolve = (patch: Partial<ResolveAdaptiveNavigationPlacementInput>) =>
  resolveAdaptiveNavigationPlacement({ ...base, ...patch });

// A fixture is a window width, run through the same resolver the live hook
// uses, not a hand-picked class name.
const at = (width: number, patch: Partial<ResolveAdaptiveNavigationPlacementInput>) =>
  resolve({ sizeClass: windowSizeClassForWidth(width), ...patch });

test("width classes break at 0 / 600 / 840 / 1200 / 1600", () => {
  const cases: [number, string][] = [
    [0, "compact"], [599, "compact"], [600, "medium"], [839, "medium"],
    [840, "expanded"], [1199, "expanded"], [1200, "large"], [1599, "large"],
    [1600, "extraLarge"], [2560, "extraLarge"],
  ];
  for (const [width, expected] of cases) {
    assert.equal(windowSizeClassForWidth(width), expected, `${width}`);
  }
});

test("a phone keeps bottom tabs in portrait and in wide landscape", () => {
  for (const platform of ["ios", "android"] as const) {
    for (const sizeClass of SIZE_CLASSES) {
      const placement = resolve({ platform, sizeClass, isTablet: false, heightDp: 420 });
      assert.equal(placement.position, "bottom", `${platform} ${sizeClass}`);
      assert.equal(placement.rail, false);
      assert.equal(placement.menuInRail, false);
    }
  }
});

test("a foldable keeps a right rail folded, unfolded and half-open, in LTR and RTL", () => {
  for (const platform of ["ios", "android"] as const) {
    for (const sizeClass of SIZE_CLASSES) {
      for (const isRTL of [false, true]) {
        const placement = resolve({ platform, sizeClass, isFoldable: true, isTablet: false, isRTL, heightDp: 420 });
        assert.equal(placement.position, "right", `${platform} ${sizeClass} rtl=${isRTL}`);
      }
    }
  }
  const tabletop = resolve({
    folds: [{ orientation: "horizontal", separating: true, x: 0, y: 400, width: 900, height: 0 }],
  });
  assert.equal(tabletop.position, "right");
});

test("a tablet keeps a right rail at every window width, in LTR and RTL", () => {
  for (const platform of ["ios", "android"] as const) {
    for (const sizeClass of SIZE_CLASSES) {
      for (const isRTL of [false, true]) {
        const placement = resolve({ platform, sizeClass, isTablet: true, isRTL });
        assert.equal(placement.position, "right");
        assert.equal(placement.menuInRail, true);
      }
    }
  }
});

test("RTL never changes any placement", () => {
  for (const platform of ["ios", "android", "web", "other"] as const) {
    for (const sizeClass of SIZE_CLASSES) {
      for (const isTablet of [false, true]) {
        for (const isFoldable of [false, true]) {
          const patch = { platform, sizeClass, isTablet, isFoldable };
          assert.deepEqual(resolve({ ...patch, isRTL: true }), resolve({ ...patch, isRTL: false }));
        }
      }
    }
  }
});

test("a right-edge hardware column is consumed once; a left one is not the rail's", () => {
  const right = resolve({ platform: "ios", hardwareEdge: { edge: "right", width: 84 }, isRTL: true });
  assert.equal(right.kind, "hardware-rail");
  assert.equal(right.hardwareWidth, 84);
  assert.equal(right.expanded, false);
  const left = resolve({ platform: "ios", hardwareEdge: { edge: "left", width: 84 } });
  assert.equal(left.position, "right");
  assert.equal(left.hardwareWidth, 0);
});

test("only an extra-large window asks for labels beside icons", () => {
  for (const sizeClass of SIZE_CLASSES) {
    assert.equal(resolve({ sizeClass, isTablet: true }).expanded, sizeClass === "extraLarge");
  }
});

test("platforms with no device-family signal fall back to width", () => {
  for (const sizeClass of SIZE_CLASSES) {
    const placement = resolve({ platform: "other", sizeClass });
    const rail = sizeClass !== "compact" && sizeClass !== "medium";
    assert.equal(placement.rail, rail, sizeClass);
    assert.equal(placement.position, rail ? "right" : "bottom");
    assert.equal(placement.menuInRail, rail);
    assert.equal(
      placement.kind,
      rail ? "rail-collapsed" : sizeClass === "compact" ? "bottom-compact" : "bottom-medium",
    );
  }
});

test("posture fixtures", () => {
  for (const { name, placement, expected } of POSTURE_FIXTURES) {
    assert.deepEqual(
      { position: placement.position, menuInRail: placement.menuInRail },
      expected,
      name,
    );
    assert.equal(placement.rail, expected.position === "right", name);
  }
});

test("web is website navigation at every width, whatever the hardware hints say", () => {
  for (const width of [320, 390, 767, 768, 839, 840, 1024, 1280, 1440, 1920]) {
    const placement = at(width, { platform: "web", isFoldable: true, isTablet: true });
    assert.equal(placement.kind, "website-header", `${width}`);
    assert.equal(placement.rail, false);
    assert.equal(placement.hardwareWidth, 0);
  }
});
