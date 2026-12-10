import assert from "node:assert/strict";
import test from "node:test";
import { deviceFamily, hardwareEdgeColumn, isWideDisplay } from "./device-family.ts";
import { resolveAdaptiveNavigationPlacement } from "./adaptive-navigation.ts";
import { windowSizeClassForWidth } from "../theme/layout.ts";

const never = { wasOnceWide: false, hasHardwareEdge: false };

function placementFor(
  input: Parameters<typeof deviceFamily>[0],
  windowWidth: number,
) {
  return resolveAdaptiveNavigationPlacement({
    platform: input.platform,
    sizeClass: windowSizeClassForWidth(windowWidth),
    heightDp: input.screenHeight,
    folds: [],
    isRTL: false,
    ...deviceFamily(input),
  });
}

test("the display's short edge decides, in either orientation", () => {
  assert.equal(isWideDisplay(600, 960), true);
  assert.equal(isWideDisplay(960, 600), true);
  assert.equal(isWideDisplay(599, 1200), false);
  assert.equal(isWideDisplay(915, 412), false);
});

test("an Android tablet is a tablet from its display, even in a narrow split window", () => {
  const input = { platform: "android", isPad: false, screenWidth: 800, screenHeight: 1280, ...never } as const;
  assert.deepEqual(deviceFamily(input), { isTablet: true, isFoldable: false });
  assert.equal(placementFor(input, 400).position, "right");
});

test("an iPad is a tablet because it says so; an iPhone is not, however wide the window", () => {
  assert.equal(deviceFamily({ platform: "ios", isPad: true, screenWidth: 1024, screenHeight: 1366, ...never }).isTablet, true);
  const phone = { platform: "ios", isPad: false, screenWidth: 430, screenHeight: 932, ...never } as const;
  assert.deepEqual(deviceFamily(phone), { isTablet: false, isFoldable: false });
  assert.equal(placementFor(phone, 932).position, "bottom");
});

test("a foldable seen unfolded keeps its rail once folded", () => {
  const unfolded = { platform: "android", isPad: false, screenWidth: 768, screenHeight: 884, ...never } as const;
  assert.equal(placementFor(unfolded, 768).position, "right");

  const folded = { platform: "android", isPad: false, screenWidth: 360, screenHeight: 800, hasHardwareEdge: false } as const;
  const remembered = placementFor({ ...folded, wasOnceWide: true }, 360);
  assert.equal(remembered.position, "right");
  assert.equal(remembered.menuInRail, true);
});

test("KNOWN GAP: a cover screen never seen unfolded resolves as a phone", () => {
  // With no fold reported, nothing distinguishes this from a 360dp phone.
  // @nyc-tron/reserved-regions can report folds (fold-regions.test.ts covers
  // the policy once it does), but no binary links it yet and it has not been
  // observed on a device. Pinned until a device shows the gap closed.
  const folded = { platform: "android", isPad: false, screenWidth: 360, screenHeight: 800, ...never } as const;
  assert.deepEqual(deviceFamily(folded), { isTablet: false, isFoldable: false });
  assert.equal(placementFor(folded, 360).position, "bottom");
});

test("only a full control column counts as a hardware edge, and only on an iPad", () => {
  assert.equal(hardwareEdgeColumn("ios", 0, 59, true), null);
  assert.deepEqual(hardwareEdgeColumn("ios", 0, 84, true), { edge: "right", width: 84 });
  assert.deepEqual(hardwareEdgeColumn("ios", 84, 0, true), { edge: "left", width: 84 });
  assert.equal(hardwareEdgeColumn("android", 0, 84, false), null);
});

test("a landscape iPhone keeps bottom tabs whatever its Dynamic Island inset is", () => {
  // 59 and 62 are what current models report; 64 and 70 are the threshold
  // and beyond, which a future model or OS release could reach.
  for (const inset of [59, 62, 64, 70]) {
    for (const [left, right] of [[inset, inset], [inset, 0], [0, inset]] as const) {
      const edge = hardwareEdgeColumn("ios", left, right, false);
      assert.equal(edge, null, `inset ${left}/${right}`);

      const phone = {
        platform: "ios",
        isPad: false,
        screenWidth: 932,
        screenHeight: 430,
        wasOnceWide: false,
        hasHardwareEdge: edge !== null,
      } as const;
      assert.deepEqual(deviceFamily(phone), { isTablet: false, isFoldable: false });
      const placement = resolveAdaptiveNavigationPlacement({
        platform: "ios",
        sizeClass: windowSizeClassForWidth(932),
        heightDp: 430,
        folds: [],
        hardwareEdge: edge,
        isRTL: false,
        ...deviceFamily(phone),
      });
      assert.equal(placement.position, "bottom", `inset ${left}/${right}`);
      assert.equal(placement.rail, false);
    }
  }
});
