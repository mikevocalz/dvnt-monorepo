/**
 * The prop rewrite behind ./react-native-web.tron.ts, kept free of React and
 * React Native Web so node:test can hold it to its contract.
 */

/** RNW's marker for an already-compiled style: every other value is a class name. */
export interface CompiledClassStyle {
  readonly $$css: true;
  readonly tw: string;
}

/** A pressable's style callback receives its interaction state. */
type StyleCallback = (state: never) => unknown;

export interface ClassNameProps {
  className?: string;
  style?: unknown;
}

/**
 * Moves `className` into `style` as a `$$css` entry, placed first so the
 * component's own styles still follow it. A style callback (Pressable) stays a
 * callback. Props without a class name are returned untouched, so a Tron
 * component that passes none renders exactly as plain RNW would.
 */
export function forwardClassName<P extends ClassNameProps>(
  props: P,
): Omit<P, "className"> {
  const { className, ...rest } = props;
  if (!className) return rest;

  const compiled: CompiledClassStyle = { $$css: true, tw: className };
  const style = props.style;
  const merged =
    typeof style === "function"
      ? (state: never) => [compiled, (style as StyleCallback)(state)]
      : [compiled, style];
  return { ...rest, style: merged };
}
