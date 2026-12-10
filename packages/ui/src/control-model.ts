/**
 * Prop rules shared by the Switch, Checkbox and Progress wrappers over
 * NYC-Tron UI. Pure, so they are tested without React Native.
 */

/**
 * Tron's Switch, Checkbox and ProgressBar throw a TypeError when they have
 * neither a visible label nor an accessible name. DVNT's earlier controls
 * required neither, so call sites that pass none get this generic name: it
 * keeps the screen rendering, and it is a prompt to pass a real one.
 */
export const FALLBACK_NAMES = {
  switch: "Toggle",
  checkbox: "Checkbox",
  progress: "Progress",
} as const;

export type NamedControl = keyof typeof FALLBACK_NAMES;

/** The accessible name Tron receives; never blank, so Tron never throws. */
export function controlName(
  control: NamedControl,
  accessibilityLabel: string | undefined,
  label: string | undefined,
): string {
  if (accessibilityLabel && accessibilityLabel.trim() !== "") return accessibilityLabel;
  if (label && label.trim() !== "") return label;
  return FALLBACK_NAMES[control];
}

/**
 * A progress value Tron accepts. Tron's ProgressBar throws a RangeError for a
 * value that is not finite; a missing or NaN upload percentage must draw an
 * empty bar, not take the screen down.
 */
export function progressValue(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}
