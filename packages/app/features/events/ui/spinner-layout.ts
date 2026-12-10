/**
 * Layout for a NYC-Tron `Spinner` standing where an `ActivityIndicator` was.
 *
 * `ActivityIndicator` is a box that follows its parent's alignment and centres
 * the indicator inside itself. Tron's native Spinner pins its wrapper to
 * `alignSelf: "flex-start"` and does not centre its content, so in a parent
 * that stretches its children (a plain column, a scroll view) the indicator
 * would slide to the leading edge. Passing this as `style` restores the old
 * box on native; on web Tron renders `ActivityIndicator` itself and these are
 * already its values.
 */
export const SPINNER_AS_INDICATOR = {
  alignSelf: "auto",
  alignItems: "center",
  justifyContent: "center",
} as const;
