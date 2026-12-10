/**
 * How much room the primary navigation takes from a tab screen, by edge.
 * Pure so the rail case is covered by test.
 */

/** Height of the floating tab pill plus the gap it leaves under itself. */
export const TAB_BAR_CLEARANCE = 56;
/** Height the iPad's top tab bar covers beyond the header. */
export const TAB_BAR_TOP_CLEARANCE = 52;

export interface TabBarInsetsInput {
  /** The native rail is on screen, so the tab bar is not. */
  railShown: boolean;
  /** Width the rail occupies, 0 when it is not shown. */
  railWidth: number;
  isPad: boolean;
  safeAreaBottom: number;
}

export interface TabBarInsets {
  /** Padding that clears the bottom edge: the safe area, plus the pill when there is one. */
  bottom: number;
  /** Padding that clears the iPad's top tab bar; 0 when nothing sits there. */
  top: number;
  /** Width taken on the physical right by the rail. */
  right: number;
}

export function tabBarInsets({
  railShown,
  railWidth,
  isPad,
  safeAreaBottom,
}: TabBarInsetsInput): TabBarInsets {
  if (railShown) {
    // The bar is hidden, so neither the pill nor the iPad top bar is there to
    // clear. Leaving the clearance in would strand 56pt of dead space.
    return { bottom: safeAreaBottom, top: 0, right: railWidth };
  }
  return {
    bottom: safeAreaBottom + TAB_BAR_CLEARANCE,
    top: isPad ? TAB_BAR_TOP_CLEARANCE : 0,
    right: 0,
  };
}
