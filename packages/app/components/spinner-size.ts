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
 * NOT here: React Native's large indicator (36pt). No Tron size matches it on
 * either platform, so large indicators stay on `ActivityIndicator`.
 */
export type SmallSpinnerSize = "sm" | "md";

export function smallSpinnerSize(os: string): SmallSpinnerSize {
  return os === "android" ? "sm" : "md";
}
