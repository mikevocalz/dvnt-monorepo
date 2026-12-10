/**
 * Where the primary navigation sits. Pure: no react-native import, so
 * `node --test` covers every platform, posture and width.
 *
 * PLATFORM BEHAVIOR:
 * - iOS / Android phone: bottom tabs in portrait AND landscape. A wide
 *   landscape window does not make a phone a tablet.
 * - iOS / Android tablet or foldable: a rail on the physical right edge at
 *   every window width, including a 320pt split view and a folded cover
 *   screen, so the chrome does not jump sides as the window resizes.
 * - Web: always the website navigation. The web shell keeps its own
 *   breakpoints; this policy never asks it for a rail.
 *
 * NOT in this module (honest scope):
 * - Detecting a fold. The caller passes `folds` / `isFoldable`; with neither,
 *   a folded foldable is indistinguishable from a phone.
 * - RTL. `isRTL` is accepted so callers cannot forget it exists, and is
 *   ignored on purpose: the rail is physically right in both directions.
 */
import type { WindowSizeClass } from "../theme/layout.ts";

/** The part of a hinge or fold the policy needs: that one exists. */
export interface FoldLayout {
  orientation: "vertical" | "horizontal";
  /** True when the fold splits the window into two usable areas. */
  separating: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AdaptiveNavigationKind =
  | "website-header"
  | "bottom-compact"
  | "bottom-medium"
  | "rail-collapsed"
  | "rail-expanded"
  | "hardware-rail";

/** A full-height system-reserved column on a physical edge. */
export interface HardwareEdgeColumn {
  edge: "left" | "right";
  width: number;
}

export interface AdaptiveNavigationPlacement {
  kind: AdaptiveNavigationKind;
  /** Physical position. Rails are always `right`. */
  position: "top" | "bottom" | "right";
  /** True when the app draws a side rail. */
  rail: boolean;
  /** True when the window is wide enough for labels beside icons. */
  expanded: boolean;
  /** Width of a system-reserved right-edge column the rail sits inside, else 0. */
  hardwareWidth: number;
  /** True when the Menu button belongs at the foot of the rail. */
  menuInRail: boolean;
}

export const websiteHeaderPlacement: AdaptiveNavigationPlacement = {
  kind: "website-header",
  position: "top",
  rail: false,
  expanded: false,
  hardwareWidth: 0,
  menuInRail: false,
};

export interface ResolveAdaptiveNavigationPlacementInput {
  platform: "android" | "ios" | "web" | "other";
  sizeClass: WindowSizeClass;
  /** Window height in dp/points. */
  heightDp: number;
  folds: readonly FoldLayout[];
  hardwareEdge?: HardwareEdgeColumn | null;
  isRTL: boolean;
  /** Stable capabilities: folding or resizing must not turn these off. */
  isFoldable?: boolean;
  isTablet?: boolean;
}

const WIDTH_RAIL_CLASSES: readonly WindowSizeClass[] = [
  "expanded",
  "large",
  "extraLarge",
];

/**
 * Native navigation follows the device family, not the current window width.
 * Platforms that are neither iOS, Android nor web have no family signal, so
 * they fall back to width.
 */
export function resolveAdaptiveNavigationPlacement({
  platform,
  sizeClass,
  folds,
  hardwareEdge,
  isFoldable,
  isTablet,
}: ResolveAdaptiveNavigationPlacementInput): AdaptiveNavigationPlacement {
  if (platform === "web") return websiteHeaderPlacement;

  if (platform === "other") {
    const rail = WIDTH_RAIL_CLASSES.includes(sizeClass);
    return {
      kind: rail
        ? "rail-collapsed"
        : sizeClass === "compact"
          ? "bottom-compact"
          : "bottom-medium",
      position: rail ? "right" : "bottom",
      rail,
      expanded: false,
      hardwareWidth: 0,
      menuInRail: rail,
    };
  }

  const foldable =
    Boolean(isFoldable) || folds.length > 0 || Boolean(hardwareEdge?.width);
  const hardwareWidth =
    platform === "ios" && hardwareEdge?.edge === "right"
      ? hardwareEdge.width
      : 0;
  // Only an explicit `isTablet: false` identifies a phone. An unknown family
  // falls back to width rather than guessing "phone".
  const identifiedPhone = isTablet === false && !foldable;
  const rail =
    !identifiedPhone && (foldable || Boolean(isTablet) || sizeClass !== "compact");
  const expanded = rail && !hardwareWidth && sizeClass === "extraLarge";

  return {
    kind: !rail
      ? "bottom-compact"
      : hardwareWidth
        ? "hardware-rail"
        : expanded
          ? "rail-expanded"
          : "rail-collapsed",
    position: rail ? "right" : "bottom",
    rail,
    expanded,
    hardwareWidth,
    menuInRail: rail && (foldable || Boolean(isTablet)),
  };
}
