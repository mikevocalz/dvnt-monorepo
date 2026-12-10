/**
 * Live navigation placement for native: the window, the display and the safe
 * area, resolved through the pure policy in `./adaptive-navigation.ts`.
 * Re-renders on rotation, resize and fold.
 *
 * PLATFORM BEHAVIOR:
 * - iOS: `Platform.isPad` identifies a tablet. On an iPad, a safe-area inset
 *   of 64pt or more on a side edge is treated as a system-reserved control
 *   column. An iPhone's side inset is always a cutout, never a column.
 * - Android: there is no tablet flag, so a display whose short edge is 600dp
 *   or more is a tablet. The DISPLAY (`Dimensions.get("screen")`), not the
 *   window, so a tablet in split-screen keeps its rail.
 * - Folds: `@nyc-tron/reserved-regions` reports hinge and fold divisions
 *   (androidx.window FoldingFeature on Android; UIKit reserved regions on
 *   iOS 27.1+). It is an Expo native module. A binary built without it gets
 *   no folds and resolves exactly as it did before the module existed.
 *
 * NOT in this hook (honest scope):
 * - A cover screen that has never been unfolded since launch. If the
 *   platform reports no fold for the cover display, it looks exactly like a
 *   phone and gets bottom tabs until the device has been seen unfolded once;
 *   the device-family store remembers that. Whether a folded device reports
 *   a region there has not been observed.
 * - Device proof. No binary has shipped with the module yet, so fold
 *   detection has not been observed on hardware. Until it has, the KNOWN GAP
 *   test in `device-family.test.ts` stays.
 * - A flip phone. With the module linked, its flat fold is a division region
 *   like any other, so it resolves to the rail at phone width. Whether that
 *   is wanted is a product decision to make with the device in hand.
 *
 * STOP-THE-LINE CHECKS:
 * - `Platform.isPad` is declared on `PlatformIOSStatic` in react-native 0.86.
 * - `isReservedRegionsAvailable()` is false and `useReservedRegions()` is
 *   empty when the module is not linked (checked in
 *   @nyc-tron/reserved-regions dist/useReservedRegions.native.js: it reads
 *   the module through `requireOptionalNativeModule`, which never throws).
 */
import { useEffect } from "react";
import { Dimensions, I18nManager, Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  isReservedRegionsAvailable,
  useReservedRegions,
} from "@nyc-tron/reserved-regions";
import { windowSizeClassForWidth } from "@dvnt/app/lib/theme/layout";
import {
  resolveAdaptiveNavigationPlacement,
  type AdaptiveNavigationPlacement,
} from "./adaptive-navigation";
import { deviceFamily, hardwareEdgeColumn, isWideDisplay } from "./device-family";
import { useDeviceFamilyStore } from "./device-family-store";
import { navigationFolds } from "./fold-regions";

export function useAdaptiveNavigationPlacement(): AdaptiveNavigationPlacement {
  // Subscribing to the window is what re-renders this on rotation and fold;
  // the display size below is read in the same pass.
  const { width, height } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const wasOnceWide = useDeviceFamilyStore((s) => s.wasOnceWide);
  const markWide = useDeviceFamilyStore((s) => s.markWide);

  const platform =
    Platform.OS === "android" ? "android" : Platform.OS === "ios" ? "ios" : "other";
  const screen = Dimensions.get("screen");
  const isPad = Platform.OS === "ios" && Platform.isPad;
  const hardwareEdge = hardwareEdgeColumn(platform, left, right, isPad);
  const folds = navigationFolds(useReservedRegions(), isReservedRegionsAvailable());

  // A fold seen once is remembered like a wide display: the device folds, and
  // it must keep its rail after it is closed onto the cover screen.
  const seenWide =
    isWideDisplay(screen.width, screen.height) || hardwareEdge !== null || folds.length > 0;

  useEffect(() => {
    if (seenWide) markWide();
  }, [seenWide, markWide]);

  return resolveAdaptiveNavigationPlacement({
    platform,
    sizeClass: windowSizeClassForWidth(width),
    heightDp: height,
    folds,
    hardwareEdge,
    isRTL: I18nManager.isRTL,
    ...deviceFamily({
      platform,
      isPad,
      screenWidth: screen.width,
      screenHeight: screen.height,
      wasOnceWide,
      hasHardwareEdge: hardwareEdge !== null,
    }),
  });
}
