/**
 * Layout tokens for the adaptive shell: window width classes and the
 * navigation rail's geometry. No imports, so the placement policy and its
 * node tests can read the same numbers the components render with.
 */

/**
 * Lower bound (inclusive) of each window width class, in dp on Android and
 * points on iOS — the units `useWindowDimensions()` already reports.
 */
export const widthClassMinDp = {
  compact: 0,
  medium: 600,
  expanded: 840,
  large: 1200,
  extraLarge: 1600,
} as const;

export type WindowSizeClass = keyof typeof widthClassMinDp;

const WIDEST_FIRST = [
  "extraLarge",
  "large",
  "expanded",
  "medium",
  "compact",
] as const satisfies readonly WindowSizeClass[];

export function windowSizeClassForWidth(widthDp: number): WindowSizeClass {
  return (
    WIDEST_FIRST.find((sizeClass) => widthDp >= widthClassMinDp[sizeClass]) ??
    "compact"
  );
}

/**
 * A display whose SHORT edge reaches this is a tablet. The short edge of the
 * whole display, not the window: a tablet in split view is still a tablet.
 */
export const TABLET_MIN_SHORT_EDGE_DP = 600;

/**
 * Rail spacing, measured inside the safe area (dp on Android, pt on iOS).
 * Components read these instead of restating the numbers.
 */
export const RAIL_SPACING = {
  /** Space above the first control. */
  top: 20,
  /** Safe-area bottom to the bottom edge of the Menu button. */
  menuBottom: 20,
  /** Clear space between the primary group and the Menu button. */
  primaryGroupGap: 40,
} as const;

/** Matches the web rail's collapsed and labelled widths in `app-shell.web.tsx`. */
export const RAIL_WIDTH = {
  collapsed: 78,
  expanded: 244,
} as const;

/**
 * Physical sides, deliberately not `start`/`end`: RTL mirrors the content
 * between them, never the chrome itself.
 */
export const NAV_PHYSICAL_EDGE = {
  rail: "right",
  drawer: "left",
} as const;
