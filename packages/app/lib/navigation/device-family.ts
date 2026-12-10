/**
 * Device family from the signals React Native reports without a native module.
 * Pure, so the "was once wide" rule is testable without a device.
 *
 * NOT in this module (honest scope): a folded foldable that has never been
 * opened in this session reports exactly what a phone reports — a short edge
 * under 600dp and no fold — so it resolves to `phone` until it is unfolded
 * once, unless `@nyc-tron/reserved-regions` is linked and reports a fold
 * (see `fold-regions.ts`); that path is unproven on a device.
 */
import { TABLET_MIN_SHORT_EDGE_DP } from "../theme/layout.ts";
import type { HardwareEdgeColumn } from "./adaptive-navigation.ts";

/**
 * A safe-area inset this wide is a system-reserved control column, not a
 * cutout: 64 clears every notch and rounded-corner inset in landscape.
 */
export const HARDWARE_EDGE_COLUMN_MIN_DP = 64;

/**
 * The reserved column on an iPad, or `null`.
 *
 * Never an iPhone, whatever its insets: a landscape iPhone with a Dynamic
 * Island reports 59 to 62pt, a few points under the threshold, and one model
 * or one OS release above it would turn every such phone into a foldable
 * with a rail. A phone's inset is a cutout by definition.
 */
export function hardwareEdgeColumn(
  platform: "android" | "ios" | "web" | "other",
  left: number,
  right: number,
  isPad: boolean,
): HardwareEdgeColumn | null {
  if (platform !== "ios" || !isPad) return null;
  const leftColumn = left >= HARDWARE_EDGE_COLUMN_MIN_DP ? left : 0;
  const rightColumn = right >= HARDWARE_EDGE_COLUMN_MIN_DP ? right : 0;
  if (leftColumn === 0 && rightColumn === 0) return null;
  return leftColumn > rightColumn
    ? { edge: "left", width: leftColumn }
    : { edge: "right", width: rightColumn };
}

/** True when the whole display, in either orientation, is tablet-sized. */
export function isWideDisplay(screenWidth: number, screenHeight: number): boolean {
  return Math.min(screenWidth, screenHeight) >= TABLET_MIN_SHORT_EDGE_DP;
}

export interface DeviceFamilyInput {
  platform: "android" | "ios" | "web" | "other";
  /** `Platform.isPad`; false off iOS. */
  isPad: boolean;
  /** The DISPLAY, not the window: split view must not shrink a tablet into a phone. */
  screenWidth: number;
  screenHeight: number;
  /** This session has already seen the display wide, or a hardware column. */
  wasOnceWide: boolean;
  hasHardwareEdge: boolean;
}

export interface DeviceFamily {
  isTablet: boolean;
  isFoldable: boolean;
}

/**
 * An iPad says so. Android has no equivalent flag, so a wide display is the
 * signal. A display that was wide and no longer is can only be a foldable
 * that has since been folded, which is why the memory maps to `isFoldable`.
 */
export function deviceFamily({
  platform,
  isPad,
  screenWidth,
  screenHeight,
  wasOnceWide,
  hasHardwareEdge,
}: DeviceFamilyInput): DeviceFamily {
  const wide = isWideDisplay(screenWidth, screenHeight);
  const isTablet = platform === "ios" ? isPad : wide;
  return {
    isTablet,
    // Wide but not a tablet is an unfolded iOS foldable; saying so on the
    // first render avoids one frame of bottom tabs before the memory is set.
    isFoldable: hasHardwareEdge || wasOnceWide || (wide && !isTablet),
  };
}
