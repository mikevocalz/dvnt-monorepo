/**
 * Which primary surface is on screen right now, and how wide the rail is.
 * One hook so the tab layouts, the inset hooks and any header that needs to
 * know where Menu lives all read the same answer.
 */
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RAIL_WIDTH } from "@dvnt/app/lib/theme/layout";
import type { AdaptiveNavigationPlacement } from "./adaptive-navigation";
import { shellSurfaces, type ShellSurfaces } from "./shell-model";
import { useAdaptiveNavigationPlacement } from "./use-adaptive-navigation-placement";

export interface ShellSurfaceState {
  placement: AdaptiveNavigationPlacement;
  surfaces: ShellSurfaces;
  /** Width the rail takes from the physical right edge, safe area included; 0 without a rail. */
  railWidth: number;
}

export function useShellSurfaces({
  hasDrawer,
}: {
  /** False where no drawer is mounted — the signed-out tabs. */
  hasDrawer: boolean;
}): ShellSurfaceState {
  const placement = useAdaptiveNavigationPlacement();
  const { right } = useSafeAreaInsets();
  const surfaces = shellSurfaces({
    placement,
    platform: Platform.OS === "web" ? "web" : "native",
    hasDrawer,
  });
  // A hardware column IS the right safe-area inset, so the rail sits inside
  // it rather than beside it.
  const railWidth = !surfaces.rail
    ? 0
    : placement.hardwareWidth || RAIL_WIDTH.collapsed + right;
  return { placement, surfaces, railWidth };
}
