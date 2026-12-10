/**
 * Sizing and placement for NYC-Tron UI's `Spinner` where it stands in for
 * React Native's `ActivityIndicator`.
 *
 * Tron's three sizes do not mean the same thing on every platform: "md" is the
 * 20pt indicator on iOS and web but 32dp on Android, where "sm" is the 20dp
 * one. A row or button laid out around a small indicator would grow on
 * Android if it were given "md".
 */
export type IndicatorSize = "small" | "large";
export type TronSpinnerSize = "sm" | "md" | "lg";

export function spinnerSizeFor(size: IndicatorSize, os: string): TronSpinnerSize {
  if (size === "large") return "lg";
  return os === "android" ? "sm" : "md";
}

/**
 * Tron's native Spinner pins itself to `alignSelf: "flex-start"`, which
 * overrides a parent's `alignItems: "center"`. `ActivityIndicator` followed
 * the parent, so the sites that swapped pass this to keep doing so.
 */
export const SPINNER_FOLLOWS_PARENT = { alignSelf: "auto" } as const;
