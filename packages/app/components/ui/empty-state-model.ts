/**
 * Layout and colour rules for DVNT's EmptyState on NYC-Tron UI's EmptyState.
 * Pure, so they are tested without React Native.
 */

const SIX_DIGIT_HEX = /^#[0-9a-f]{6}$/i;

/**
 * `accent` with an alpha byte appended, for the icon's glow. Only a six-digit
 * hex can take one; anything else (a named colour, rgb()) gets no glow rather
 * than an invalid colour string.
 */
export function glowColor(accent: string, alphaHex: "08" | "12"): string {
  return SIX_DIGIT_HEX.test(accent) ? `${accent}${alphaHex}` : "transparent";
}

/** Vertical padding in points: the inline variant sits inside a list or card. */
export function emptyStatePadding(compact: boolean): number {
  return compact ? 32 : 64;
}

/**
 * Tron's EmptyState is rendered `unstyled` with these, because DVNT's title is
 * larger than Tron's default and two font-size utilities on one element would
 * leave the result to stylesheet order.
 */
export const EMPTY_STATE_CLASSES = {
  root: "flex-1 px-8",
  title: "mb-2 text-xl font-semibold text-text",
  description: "max-w-[280px] text-base leading-6 text-text-muted",
  action: "mt-6",
} as const;
