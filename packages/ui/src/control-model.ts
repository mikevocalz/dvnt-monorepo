/**
 * Prop rules shared by the Switch, Checkbox and Progress wrappers over
 * NYC-Tron UI. Pure, so they are tested without React Native.
 */

/**
 * Tron's Switch, Checkbox and ProgressBar throw a TypeError when they have
 * neither a visible label nor an accessible name. DVNT's earlier controls
 * required neither, so a call site that passes none gets this generic name
 * and a development warning: the screen keeps rendering, and the missing
 * label is visible to whoever wrote it.
 */
export const FALLBACK_NAMES = {
  switch: "Toggle",
  checkbox: "Checkbox",
  progress: "Progress",
} as const;

export type NamedControl = keyof typeof FALLBACK_NAMES;

/** What a developer reads when a control reaches the generic name. */
export function missingNameWarning(control: NamedControl): string {
  return (
    `[@dvnt/ui] A ${control} was rendered without \`accessibilityLabel\` or \`label\`. ` +
    `Screen readers announce it as "${FALLBACK_NAMES[control]}", which says nothing about what it controls. ` +
    "Pass the visible label of its row."
  );
}

export type MissingNameReporter = (control: NamedControl) => void;

/**
 * Development only, and once per control kind: the wrappers ask for a name
 * on every render, and a warning per render would bury the first one.
 */
export function createMissingNameReporter(
  warn: (message: string) => void,
  isProduction: () => boolean,
): MissingNameReporter {
  const reported = new Set<NamedControl>();
  return (control) => {
    if (isProduction() || reported.has(control)) return;
    reported.add(control);
    warn(missingNameWarning(control));
  };
}

export const warnMissingName: MissingNameReporter = createMissingNameReporter(
  (message) => console.warn(message),
  () => process.env.NODE_ENV === "production",
);

/**
 * The accessible name Tron receives; never blank, so Tron never throws.
 * `onMissing` hears about every fall back to the generic name.
 */
export function controlName(
  control: NamedControl,
  accessibilityLabel: string | undefined,
  label: string | undefined,
  onMissing: MissingNameReporter = warnMissingName,
): string {
  if (accessibilityLabel && accessibilityLabel.trim() !== "") return accessibilityLabel;
  if (label && label.trim() !== "") return label;
  onMissing(control);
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
