/**
 * Clearance for content that would otherwise sit under the primary navigation.
 *
 * `NativeTabs` draws a detached pill that hovers above the home indicator, so
 * `insets.bottom` alone is not enough — the last row of every list was landing
 * behind it. Measured on a 393x852pt device: the pill occupies roughly 72pt and
 * floats ~17pt off the bottom edge, so the content has to clear the inset plus
 * the pill.
 *
 * On a tablet or foldable the bar is hidden and a rail takes the physical
 * right edge instead, so there is no pill and no iPad top bar to clear. The
 * arithmetic lives in `lib/navigation/tab-bar-insets.ts`, where it is tested.
 *
 * ponytail: measured constants, not a layout-measuring hook. If the pill ever
 * becomes resizable, swap them for the real measurement — until then an
 * `onLayout` round-trip per screen buys nothing.
 */

import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tabBarInsets, type TabBarInsets } from "@dvnt/app/lib/navigation/tab-bar-insets";
import { useShellSurfaces } from "@dvnt/app/lib/navigation/use-shell-surfaces";

export {
  TAB_BAR_CLEARANCE,
  TAB_BAR_TOP_CLEARANCE,
} from "@dvnt/app/lib/navigation/tab-bar-insets";

function useInsets(): TabBarInsets {
  const insets = useSafeAreaInsets();
  // Only `rail` and its width are read, and neither depends on the drawer.
  const { surfaces, railWidth } = useShellSurfaces({ hasDrawer: false });
  return tabBarInsets({
    railShown: surfaces.rail,
    railWidth,
    isPad: Platform.OS === "ios" && Platform.isPad,
    safeAreaBottom: insets.bottom,
  });
}

/** Padding that puts the last row clear of the bottom edge and, on a phone, the floating tab bar. */
export function useTabBarInset(extra = 0): number {
  return useInsets().bottom + extra;
}

/**
 * Padding that puts the first row clear of the iPad's top tab bar.
 *
 * iPadOS renders NativeTabs as a bar across the top, floating over the
 * screen's content. Zero on a phone, where the bar is at the bottom, and zero
 * whenever the rail is shown, because the bar is hidden then.
 */
export function useTabBarTopInset(extra = 0): number {
  return useInsets().top + extra;
}

/**
 * Width the rail takes from the physical right edge of the WINDOW, safe area
 * included; 0 on a phone.
 *
 * Tab screens do not need it: the rail is laid out beside the navigator, so
 * they are already narrower. It is for anything positioned against the window
 * rather than its parent — a portal, a toast, a sheet — that must not land
 * under the rail.
 */
export function useTabBarRailInset(): number {
  return useInsets().right;
}
