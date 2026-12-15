/**
 * Picks the NYC-Tron `Spinner` size that draws at React Native's small
 * `ActivityIndicator` size (20pt), so swapping one for the other does not
 * move the layout around it.
 *
 * PLATFORM BEHAVIOR:
 * - Android: Tron `sm` is a 20dp Compose indicator; `md` is 32dp.
 * - iOS and web: Tron `md` is the system's regular (20pt) indicator; `sm` is
 *   the smaller control size (iOS) or the regular one drawn at 80% (web).
 *
 * NOT matched: React Native's large indicator (36pt). No Tron size draws at
 * 36pt on either platform, so a large indicator whose surroundings depend on
 * its size stays on `ActivityIndicator`. `spinnerSizeFor("large", …)` answers
 * Tron's largest for the full-screen loading states that already use it.
 */
export type SmallSpinnerSize = "sm" | "md";
export type IndicatorSize = "small" | "large";
export type TronSpinnerSize = "sm" | "md" | "lg";

export function smallSpinnerSize(os: string): SmallSpinnerSize {
  return os === "android" ? "sm" : "md";
}

export function spinnerSizeFor(size: IndicatorSize, os: string): TronSpinnerSize {
  return size === "large" ? "lg" : smallSpinnerSize(os);
}

/**
 * Tron's native Spinner pins itself to `alignSelf: "flex-start"`, which
 * overrides a parent's `alignItems: "center"`. `ActivityIndicator` followed
 * the parent, so the sites that swapped pass this to keep doing so.
 */
export const SPINNER_FOLLOWS_PARENT = { alignSelf: "auto" } as const;
