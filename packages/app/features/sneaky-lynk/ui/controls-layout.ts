/** Apple HIG and WCAG 2.5.5 minimum: every room control is at least this square. */
export const MIN_TOUCH_TARGET = 44;

/** Side of a dock or quick-action button. A caller's diameter can grow it, never shrink it below 44pt. */
export function controlButtonSize(diameter: number | undefined, compact: boolean): number {
  return Math.max(MIN_TOUCH_TARGET, diameter ?? (compact ? MIN_TOUCH_TARGET : 52));
}

/** Dock geometry is width-driven and never trades away a 44pt touch target. */
export function controlsLayout(width: number, leftInset: number, rightInset: number, count: number) {
  const sidePadding = 8;
  const glassPadding = 8;
  const available = Math.max(0, width - leftInset - rightInset - sidePadding * 2 - glassPadding * 2 - 2);
  const gap = 6;
  const size = Math.max(MIN_TOUCH_TARGET, Math.min(52, Math.floor((available - gap * (count - 1)) / count)));
  return { size, gap, sidePadding, glassPadding };
}
