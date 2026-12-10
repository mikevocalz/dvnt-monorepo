/**
 * Which element DVNT's Text renders through NYC-Tron UI's semantic set, and
 * when it cannot. Pure, so the rules are tested without React Native.
 */

export type TextVariant =
  | "default" | "h1" | "h2" | "h3" | "h4" | "p" | "blockquote" | "code"
  | "lead" | "large" | "small" | "muted";

/** Heading level for the heading variants; the rest are plain text. */
export function headingLevel(variant: TextVariant): 1 | 2 | 3 | 4 | null {
  switch (variant) {
    case "h1": return 1;
    case "h2": return 2;
    case "h3": return 3;
    case "h4": return 4;
    default: return null;
  }
}

/** Props Tron's web text elements understand; `data-*` and `aria-*` also pass. */
const SEMANTIC_PROPS: ReadonlySet<string> = new Set([
  "children", "className", "style", "numberOfLines", "selectable", "id",
  "nativeID", "hidden", "title", "dataSet", "testID", "dir", "lang", "role",
  "accessibilityLiveRegion", "accessibilityLabel", "accessibilityRole",
  "accessibilityHint", "ref", "key",
]);

/**
 * Whether these props need React Native's own Text.
 *
 * On iOS and Android Tron's Text is React Native's Text and forwards every
 * prop, so the answer is always no. On web it is a `<span>`: `onPress`,
 * `onLayout`, `ellipsizeMode` and the like would reach the DOM as unknown
 * attributes and do nothing, so a caller that passes one keeps the React
 * Native Web Text that implements them.
 */
export function needsNativeText(props: Readonly<Record<string, unknown>>, platform: string): boolean {
  if (platform !== "web") return false;
  return Object.keys(props).some(
    (key) =>
      props[key] !== undefined &&
      !SEMANTIC_PROPS.has(key) &&
      !key.startsWith("aria-") &&
      !key.startsWith("data-"),
  );
}
