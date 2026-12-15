/**
 * Which NYC-Tron UI control DVNT's Input renders. Pure, so the choice is
 * tested without React Native.
 */

export type InputShape = "text-field" | "bare";

export interface InputShapeInput {
  label?: string;
  secureTextEntry?: boolean;
  hasRightIcon: boolean;
}

/**
 * Tron's TextField needs a label and has a start adornment only. A password
 * field (show/hide toggle) or a field with a right icon needs a trailing
 * slot, and a label-less field has no label to give, so both use Tron's bare
 * `Input` inside DVNT's own frame.
 */
export function inputShape({ label, secureTextEntry, hasRightIcon }: InputShapeInput): InputShape {
  if (!label) return "bare";
  if (secureTextEntry || hasRightIcon) return "bare";
  return "text-field";
}

/** Accessible name of the show/hide control; it names the action, not the state. */
export function secureToggleLabel(hidden: boolean): string {
  return hidden ? "Show password" : "Hide password";
}

/**
 * The frame around a bare input. `border-border-strong` because the border is
 * the field's only visible edge on the app background (WCAG 1.4.11);
 * `border-border` is a 1.24:1 divider.
 */
export function inputFrameClassName(hasError: boolean): string {
  return [
    // px, not `min-h-12`: NativeWind's rem is 14 on native, which makes that 42pt.
    "min-h-[48px] flex-row items-center gap-2 rounded-control border bg-surface-sunken px-3",
    hasError ? "border-danger" : "border-border-strong",
  ].join(" ");
}
