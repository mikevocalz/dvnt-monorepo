/**
 * Live navigation placement for native: the window, the display and the safe
 * area, resolved through the pure policy in `./adaptive-navigation.ts`.
 * Re-renders on rotation, resize and fold.
 *
 * PLATFORM BEHAVIOR:
 * - iOS: `Platform.isPad` identifies a tablet. A safe-area inset of 64pt or
 *   more on a side edge is treated as a system-reserved control column.
 * - Android: there is no tablet flag, so a display whose short edge is 600dp
 *   or more is a tablet. The DISPLAY (`Dimensions.get("screen")`), not the
 *   window, so a tablet in split-screen keeps its rail.
 *
 * NOT in this hook (honest scope):
 * - Fold detection. `folds` is always `[]`: this repo has no native module
 *   that reports a hinge or a posture (androidx.window FoldingFeature on
 *   Android, nothing public on iOS). A foldable is therefore recognised only
 *   once its display has been seen wide in this session, which the
 *   device-family store remembers. A cover screen that has never been
 *   unfolded since launch looks exactly like a phone and gets bottom tabs.
 *
 * STOP-THE-LINE CHECKS:
 * - `Platform.isPad` is declared on `PlatformIOSStatic` in react-native 0.86.
 * - If a fold module is added, pass its regions as `folds` and delete the
 *   KNOWN GAP test in `device-family.test.ts`.
 */
import { useEffect } from "react";
import { Dimensions, I18nManager, Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { windowSizeClassForWidth } from "@dvnt/app/lib/theme/layout";
import {
  resolveAdaptiveNavigationPlacement,
  type AdaptiveNavigationPlacement,
} from "./adaptive-navigation";
import { deviceFamily, hardwareEdgeColumn, isWideDisplay } from "./device-family";
import { useDeviceFamilyStore } from "./device-family-store";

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
  const hardwareEdge = hardwareEdgeColumn(platform, left, right);
  const seenWide =
    isWideDisplay(screen.width, screen.height) || hardwareEdge !== null;

  useEffect(() => {
    if (seenWide) markWide();
  }, [seenWide, markWide]);

  return resolveAdaptiveNavigationPlacement({
    platform,
    sizeClass: windowSizeClassForWidth(width),
    heightDp: height,
    folds: [],
    hardwareEdge,
    isRTL: I18nManager.isRTL,
    ...deviceFamily({
      platform,
      isPad: Platform.OS === "ios" && Platform.isPad,
      screenWidth: screen.width,
      screenHeight: screen.height,
      wasOnceWide,
      hasHardwareEdge: hardwareEdge !== null,
    }),
  });
}
