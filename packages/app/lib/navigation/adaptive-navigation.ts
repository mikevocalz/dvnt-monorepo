/**
 * Where the primary navigation sits. A thin adapter: NYC-Tron UI's
 * `resolveNavigationShell` (`@nyc-tron/core/navigation`) decides the shell
 * from the hardware FAMILY, and this module adds what is DVNT's own: the
 * Menu-in-rail rule, the iOS hardware control column, the expanded rail, and
 * a window-width fallback for the cases Tron leaves unresolved. Pure: no
 * react-native import, so `node --test` covers every platform, posture and
 * width.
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
 * - Tron's `windows-drawer` and `macos-sidebar` shells. DVNT ships neither
 *   platform and never passes one, so they cannot be returned.
 */
import {
  resolveNavigationShell,
  type DeviceFamily as TronDeviceFamily,
} from "@nyc-tron/core/navigation";
import type { FoldLayout as TronFoldLayout } from "@nyc-tron/core/folds";

import type { WindowSizeClass } from "../theme/layout.ts";

/**
 * The part of a hinge or fold the policy needs: that one exists. Tron's
 * `foldLayoutsFromRegions` output satisfies it.
 */
export type FoldLayout = Pick<
  TronFoldLayout,
  "orientation" | "separating" | "x" | "y" | "width" | "height"
>;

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

type FamilyInput = Pick<
  ResolveAdaptiveNavigationPlacementInput,
  "folds" | "hardwareEdge" | "isFoldable" | "isTablet"
>;

/** A fold, a remembered fold or a hardware control column: the device folds. */
function isFoldableDevice({ folds, hardwareEdge, isFoldable }: FamilyInput): boolean {
  return Boolean(isFoldable) || folds.length > 0 || Boolean(hardwareEdge?.width);
}

/**
 * DVNT's device signals as the hardware family Tron's shell resolver takes.
 * Only an explicit `isTablet: false` identifies a phone; with no signal the
 * family is `unknown`, which Tron leaves unresolved rather than guessing.
 */
export function tronDeviceFamily(input: FamilyInput): TronDeviceFamily {
  if (isFoldableDevice(input)) return "foldable";
  if (input.isTablet === true) return "tablet";
  if (input.isTablet === false) return "phone";
  return "unknown";
}

function bottomTabs(sizeClass: WindowSizeClass, byWidth: boolean): AdaptiveNavigationPlacement {
  return {
    // A device identified as a phone is always the compact bar; only the
    // width fallback distinguishes a medium window.
    kind: byWidth && sizeClass !== "compact" ? "bottom-medium" : "bottom-compact",
    position: "bottom",
    rail: false,
    expanded: false,
    hardwareWidth: 0,
    menuInRail: false,
  };
}

/**
 * Native navigation follows the device family, not the current window width.
 * Tron answers `unresolved` when it has no family: an unknown iOS or Android
 * device, and platforms that are neither iOS, Android nor web. Those fall
 * back to width here.
 */
export function resolveAdaptiveNavigationPlacement(
  input: ResolveAdaptiveNavigationPlacementInput,
): AdaptiveNavigationPlacement {
  const { platform, sizeClass, hardwareEdge, isTablet } = input;
  const native = platform === "android" || platform === "ios";

  const shell = resolveNavigationShell(
    platform === "web"
      ? { runtime: "web", family: "unknown" }
      : {
          runtime: "native",
          // `other` has no family signal at all, so Tron is asked without a platform.
          platform: native ? platform : undefined,
          family: native ? tronDeviceFamily(input) : "unknown",
        },
  );

  if (shell.kind === "web-header") return websiteHeaderPlacement;
  if (shell.kind === "bottom-tabs") return bottomTabs(sizeClass, false);

  if (shell.kind !== "physical-right-rail") {
    // Width fallback. A native device of unknown family takes a rail from
    // `medium` up; a platform with no family signal only from `expanded`,
    // and never claims the Menu button for a rail it cannot vouch for.
    const rail = native ? sizeClass !== "compact" : WIDTH_RAIL_CLASSES.includes(sizeClass);
    if (!rail) return bottomTabs(sizeClass, !native);
    if (!native) {
      return {
        kind: "rail-collapsed",
        position: "right",
        rail: true,
        expanded: false,
        hardwareWidth: 0,
        menuInRail: true,
      };
    }
  }

  const hardwareWidth =
    platform === "ios" && hardwareEdge?.edge === "right" ? hardwareEdge.width : 0;
  const expanded = !hardwareWidth && sizeClass === "extraLarge";

  return {
    kind: hardwareWidth ? "hardware-rail" : expanded ? "rail-expanded" : "rail-collapsed",
    position: "right",
    rail: true,
    expanded,
    hardwareWidth,
    menuInRail: isFoldableDevice(input) || Boolean(isTablet),
  };
}
