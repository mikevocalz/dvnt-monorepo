/**
 * Rail geometry as a pure function of the window, so the spacing rules are
 * asserted by test instead of eyeballed on a device.
 *
 * Top to bottom: Create, then free space, then the primary group, then
 * exactly `RAIL_SPACING.primaryGroupGap` of clear space, then Menu, whose
 * bottom edge is exactly `RAIL_SPACING.menuBottom` above the safe area.
 * The primary group is bottom-aligned: on a tablet held by its edges the
 * thumb rests low, not at the top of a 1300pt column.
 *
 * `height` is the rail's own height and every value is measured from the
 * rail's top edge (y grows downward).
 */
import { RAIL_SPACING } from "../theme/layout.ts";

/** Smallest touch target the rail will draw, in pt/dp. */
export const RAIL_MIN_TARGET = 44;
/** Icon over a one-line label, the same stack the tab bar uses. */
export const RAIL_ITEM_HEIGHT = 56;
export const RAIL_ITEM_GAP = 8;
export const RAIL_BUTTON_SIZE = 48;

export interface RailBox {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

export interface RailLayout {
  /** `null` when the rail has no Create action. */
  readonly create: RailBox | null;
  /** The region the primary group may occupy. */
  readonly primary: RailBox;
  /** One box per item at rest. When `scrolls`, boxes above `primary.top` are reached by scrolling. */
  readonly items: readonly RailBox[];
  /** True when the items do not fit and the group must scroll. */
  readonly scrolls: boolean;
  /** `null` when there is no drawer to open. */
  readonly menu: RailBox | null;
}

export interface RailEdges {
  /** Top of the rail to the top of its first control. */
  readonly paddingTop: number;
  /** Clear space between the primary group and Menu. */
  readonly menuGap: number;
  /** Bottom of Menu to the bottom of the rail. */
  readonly paddingBottom: number;
}

/**
 * The three distances the rail component lays out with. `railLayout` builds
 * its boxes from these same values, so the tests on the boxes are tests on
 * what the component renders.
 */
export function railEdges(insets: {
  readonly top: number;
  readonly bottom: number;
}): RailEdges {
  return {
    paddingTop: insets.top + RAIL_SPACING.top,
    menuGap: RAIL_SPACING.primaryGroupGap,
    paddingBottom: insets.bottom + RAIL_SPACING.menuBottom,
  };
}

const box = (top: number, height: number): RailBox => ({
  top,
  bottom: top + height,
  height,
});

export function railLayout(
  height: number,
  insets: { readonly top: number; readonly bottom: number },
  itemCount: number,
  options: { readonly hasMenu?: boolean; readonly hasCreate?: boolean } = {},
): RailLayout {
  const { hasMenu = true, hasCreate = true } = options;
  const edges = railEdges(insets);
  const foot = height - edges.paddingBottom;

  const menu = hasMenu ? box(foot - RAIL_BUTTON_SIZE, RAIL_BUTTON_SIZE) : null;
  const create = hasCreate ? box(edges.paddingTop, RAIL_BUTTON_SIZE) : null;

  // Without a Menu the group takes Menu's place at the foot of the rail.
  const primaryBottom = menu ? menu.top - edges.menuGap : foot;
  const primaryTop = Math.min(
    primaryBottom,
    create ? create.bottom + RAIL_ITEM_GAP : edges.paddingTop,
  );

  const contentHeight =
    itemCount * RAIL_ITEM_HEIGHT + Math.max(0, itemCount - 1) * RAIL_ITEM_GAP;
  const scrolls = contentHeight > primaryBottom - primaryTop;

  const firstTop = primaryBottom - contentHeight;
  const items = Array.from({ length: itemCount }, (_, i) =>
    box(firstTop + i * (RAIL_ITEM_HEIGHT + RAIL_ITEM_GAP), RAIL_ITEM_HEIGHT),
  );

  return {
    create,
    primary: box(primaryTop, primaryBottom - primaryTop),
    items,
    scrolls,
    menu,
  };
}
